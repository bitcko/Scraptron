//! The text of a file a person attached, for assistants that have no file tools of their own (the CEO
//! Manager, the Product Owner, the Scrum Master): plain text as it is, PDFs, Word, PowerPoint, Excel and
//! OpenDocument files. The server reads them; nothing runs on a worker.

use std::io::{Cursor, Read};

/// The most text taken from one part of an office file, so a small zip can't grow into gigabytes.
const MAX_UNPACKED: u64 = 64 << 20;

/// The text of `data`, a file called `name`. An error says why there is none, in words for the assistant.
pub fn text_of(name: &str, data: &[u8]) -> Result<String, String> {
    let ext = name.rsplit_once('.').map(|(_, e)| e.to_ascii_lowercase()).unwrap_or_default();
    let text = match ext.as_str() {
        "pdf" => pdf(data)?,
        "docx" | "docm" | "dotx" => docx(data)?,
        "pptx" | "pptm" => pptx(data)?,
        "xlsx" | "xlsm" => xlsx(data)?,
        "odt" | "ods" | "odp" => odf(data)?,
        "doc" | "xls" | "ppt" => return Err(format!("{name} is in an old Office format Scraptron can't read. Ask for it as .docx, .xlsx, .pptx or PDF.")),
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "svg" | "heic" | "bmp" => {
            return Err(format!("{name} is a picture; you can only read text. Ask the person to describe it, or to send it to an agent."))
        }
        _ => plain(data).ok_or_else(|| format!("{name} isn't text, and isn't a PDF or an Office file Scraptron can read."))?,
    };
    let text = tidy(&text);
    if text.trim().is_empty() {
        return Err(if ext == "pdf" {
            format!("{name} has no text in it (a scan or pictures only). Ask the person for a version with text.")
        } else {
            format!("{name} is empty.")
        });
    }
    Ok(text)
}

/// UTF-8 text with no NUL bytes (a leading byte-order mark dropped); anything else isn't text.
fn plain(data: &[u8]) -> Option<String> {
    let data = data.strip_prefix(b"\xEF\xBB\xBF").unwrap_or(data);
    let s = std::str::from_utf8(data).ok()?;
    (!s.contains('\0')).then(|| s.to_string())
}

fn pdf(data: &[u8]) -> Result<String, String> {
    // A damaged PDF can make the reader panic; that is a file it can't read, not a crash.
    let data = data.to_vec();
    std::panic::catch_unwind(move || pdf_extract::extract_text_from_mem(&data))
        .map_err(|_| "This PDF couldn't be read (damaged or unusual). Ask the person for another copy.".to_string())?
        .map_err(|e| format!("This PDF couldn't be read: {e}. If it is protected by a password, ask for an unprotected copy."))
}

/// The office file's parts: a zip.
fn archive(data: &[u8]) -> Result<zip::ZipArchive<Cursor<&[u8]>>, String> {
    zip::ZipArchive::new(Cursor::new(data)).map_err(|_| "This file is damaged, or not the Office file its name says.".to_string())
}

/// One part of the zip as text, if it is there.
fn part(zip: &mut zip::ZipArchive<Cursor<&[u8]>>, name: &str) -> Option<String> {
    let f = zip.by_name(name).ok()?;
    let mut s = String::new();
    f.take(MAX_UNPACKED).read_to_string(&mut s).ok()?;
    Some(s)
}

/// Names of the parts `prefix<N>.xml`, in the order of N.
fn numbered(zip: &zip::ZipArchive<Cursor<&[u8]>>, prefix: &str) -> Vec<String> {
    let mut found: Vec<(u32, String)> = zip
        .file_names()
        .filter_map(|n| {
            let n = n.ok()?.into_owned();
            let num = n.strip_prefix(prefix)?.strip_suffix(".xml")?.parse().ok()?;
            Some((num, n))
        })
        .collect();
    found.sort();
    found.into_iter().map(|(_, n)| n).collect()
}

fn docx(data: &[u8]) -> Result<String, String> {
    let mut zip = archive(data)?;
    let body = part(&mut zip, "word/document.xml").ok_or("This Word file has no document in it.")?;
    Ok(ooxml_text(&body))
}

fn pptx(data: &[u8]) -> Result<String, String> {
    let mut zip = archive(data)?;
    let slides = numbered(&zip, "ppt/slides/slide");
    let mut out = String::new();
    for (i, name) in slides.iter().enumerate() {
        if let Some(xml) = part(&mut zip, name) {
            out.push_str(&format!("## Slide {}\n\n{}\n\n", i + 1, ooxml_text(&xml).trim()));
        }
    }
    Ok(out)
}

fn xlsx(data: &[u8]) -> Result<String, String> {
    let mut zip = archive(data)?;
    let shared: Vec<String> = part(&mut zip, "xl/sharedStrings.xml").map(|x| elements(&x, "si").iter().map(|si| ooxml_text(si).trim_end().to_string()).collect()).unwrap_or_default();
    let names: Vec<String> = part(&mut zip, "xl/workbook.xml").map(|x| tags(&x, "sheet").iter().filter_map(|t| attr(t, "name")).collect()).unwrap_or_default();
    let sheets = numbered(&zip, "xl/worksheets/sheet");
    let mut out = String::new();
    for (i, name) in sheets.iter().enumerate() {
        let Some(xml) = part(&mut zip, name) else { continue };
        let title = if names.len() == sheets.len() { names[i].clone() } else { format!("Sheet {}", i + 1) };
        out.push_str(&format!("## {title}\n\n"));
        for row in elements(&xml, "row") {
            let cells: Vec<String> = cells(&row)
                .into_iter()
                .map(|(kind, value)| match kind.as_deref() {
                    Some("s") => value.trim().parse::<usize>().ok().and_then(|i| shared.get(i).cloned()).unwrap_or_default(),
                    _ => value,
                })
                .collect();
            if cells.iter().any(|c| !c.is_empty()) {
                out.push_str(&cells.join("\t"));
                out.push('\n');
            }
        }
        out.push('\n');
    }
    Ok(out)
}

/// A row's cells: their type (`t`) and the value (`<v>`, or the text of an inline string).
fn cells(row: &str) -> Vec<(Option<String>, String)> {
    let mut out = vec![];
    for (open, inner) in elements_with_tag(row, "c") {
        let kind = attr(&open, "t");
        let value = if kind.as_deref() == Some("inlineStr") { ooxml_text(&inner) } else { elements(&inner, "v").first().map(|v| unescape(v)).unwrap_or_default() };
        out.push((kind, value));
    }
    out
}

fn odf(data: &[u8]) -> Result<String, String> {
    let mut zip = archive(data)?;
    let content = part(&mut zip, "content.xml").ok_or("This OpenDocument file has no content in it.")?;
    let body = content.find("<office:body").map(|i| &content[i..]).unwrap_or(&content);
    let mut out = String::new();
    walk(body, |ev| match ev {
        Xml::Text(t) => out.push_str(&unescape(t)),
        Xml::Close("text:p" | "text:h" | "table:table-row" | "text:list-item") => out.push('\n'),
        Xml::Close("table:table-cell") | Xml::Empty("text:tab") | Xml::Open("text:tab") => out.push('\t'),
        Xml::Empty("text:s") => out.push(' '),
        Xml::Empty("text:line-break") => out.push('\n'),
        _ => {}
    });
    Ok(out)
}

/// Text of Word, PowerPoint and Excel XML: what is inside `<w:t>`, `<a:t>` or `<t>`, a line for each paragraph.
fn ooxml_text(xml: &str) -> String {
    let mut out = String::new();
    let mut in_text = false;
    walk(xml, |ev| match ev {
        Xml::Open(n) if local(n) == "t" => in_text = true,
        Xml::Close(n) if local(n) == "t" => in_text = false,
        Xml::Text(t) if in_text => out.push_str(&unescape(t)),
        Xml::Close(n) if local(n) == "p" => out.push('\n'),
        Xml::Empty(n) if local(n) == "tab" => out.push('\t'),
        Xml::Empty(n) if matches!(local(n), "br" | "cr") => out.push('\n'),
        _ => {}
    });
    out
}

/// What the XML walk sees: an opening tag, a closing tag, an empty tag (by name) or text between tags.
enum Xml<'a> {
    Open(&'a str),
    Close(&'a str),
    Empty(&'a str),
    Text(&'a str),
}

/// A small walk through XML, enough for office files: no DTDs, comments and processing instructions skipped.
fn walk<'a>(xml: &'a str, mut f: impl FnMut(Xml<'a>)) {
    let mut rest = xml;
    while let Some(lt) = rest.find('<') {
        if lt > 0 {
            f(Xml::Text(&rest[..lt]));
        }
        rest = &rest[lt..];
        if let Some(after) = rest.strip_prefix("<![CDATA[") {
            let end = after.find("]]>").unwrap_or(after.len());
            f(Xml::Text(&after[..end]));
            rest = after.get(end + 3..).unwrap_or("");
            continue;
        }
        let Some(gt) = rest.find('>') else { return };
        let tag = &rest[1..gt];
        rest = &rest[gt + 1..];
        if tag.starts_with(['?', '!']) {
            continue;
        }
        let empty = tag.ends_with('/');
        let name = tag.trim_start_matches('/').split(|c: char| c.is_whitespace() || c == '/').next().unwrap_or("");
        f(if tag.starts_with('/') {
            Xml::Close(name)
        } else if empty {
            Xml::Empty(name)
        } else {
            Xml::Open(name)
        });
    }
    if !rest.is_empty() {
        f(Xml::Text(rest));
    }
}

/// A tag's name without its namespace (`w:t` → `t`).
fn local(name: &str) -> &str {
    name.rsplit(':').next().unwrap_or(name)
}

/// The contents of each `<name …>…</name>` (not nested in itself), as raw XML.
fn elements(xml: &str, name: &str) -> Vec<String> {
    elements_with_tag(xml, name).into_iter().map(|(_, inner)| inner).collect()
}

/// Each `<name …>…</name>` (or `<name …/>`, with nothing inside): its opening tag and its contents.
fn elements_with_tag(xml: &str, name: &str) -> Vec<(String, String)> {
    let mut out = vec![];
    let mut rest = xml;
    let open = format!("<{name}");
    let close = format!("</{name}>");
    while let Some(i) = rest.find(&open) {
        let after = &rest[i + open.len()..];
        // `<c` must not match `<cols`.
        if !after.starts_with(|c: char| c.is_whitespace() || c == '>' || c == '/') {
            rest = after;
            continue;
        }
        let Some(gt) = after.find('>') else { break };
        let tag = format!("{open}{}", &after[..=gt]);
        let body = &after[gt + 1..];
        if after[..gt].ends_with('/') {
            out.push((tag, String::new()));
            rest = body;
            continue;
        }
        let end = body.find(&close).unwrap_or(body.len());
        out.push((tag, body[..end].to_string()));
        rest = body.get(end + close.len()..).unwrap_or("");
    }
    out
}

/// The opening tags `<name …>` (or `<name …/>`), whole.
fn tags(xml: &str, name: &str) -> Vec<String> {
    elements_with_tag(xml, name).into_iter().map(|(tag, _)| tag).collect()
}

/// An attribute's value in an opening tag, unescaped.
fn attr(tag: &str, name: &str) -> Option<String> {
    let mut rest = tag;
    let key = format!("{name}=");
    loop {
        let i = rest.find(&key)?;
        let before = rest[..i].chars().last();
        let after = &rest[i + key.len()..];
        if before.is_some_and(char::is_whitespace) {
            let quote = after.chars().next().filter(|c| *c == '"' || *c == '\'')?;
            let v = &after[1..];
            return Some(unescape(&v[..v.find(quote)?]));
        }
        rest = after;
    }
}

/// XML's five entities and character references.
fn unescape(s: &str) -> String {
    if !s.contains('&') {
        return s.to_string();
    }
    let mut out = String::with_capacity(s.len());
    let mut rest = s;
    while let Some(i) = rest.find('&') {
        out.push_str(&rest[..i]);
        rest = &rest[i..];
        let Some(semi) = rest.find(';').filter(|n| *n <= 10) else {
            out.push('&');
            rest = &rest[1..];
            continue;
        };
        let entity = &rest[1..semi];
        let ch = match entity {
            "amp" => Some('&'),
            "lt" => Some('<'),
            "gt" => Some('>'),
            "quot" => Some('"'),
            "apos" => Some('\''),
            e if e.starts_with("#x") || e.starts_with("#X") => u32::from_str_radix(&e[2..], 16).ok().and_then(char::from_u32),
            e if e.starts_with('#') => e[1..].parse().ok().and_then(char::from_u32),
            _ => None,
        };
        match ch {
            Some(c) => {
                out.push(c);
                rest = &rest[semi + 1..];
            }
            None => {
                out.push('&');
                rest = &rest[1..];
            }
        }
    }
    out.push_str(rest);
    out
}

/// Line ends made plain, trailing spaces dropped, and no more than one empty line in a row.
fn tidy(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut blank = 0;
    for line in text.replace("\r\n", "\n").replace('\r', "\n").lines() {
        let line = line.trim_end();
        if line.is_empty() {
            blank += 1;
            if blank > 1 {
                continue;
            }
        } else {
            blank = 0;
        }
        out.push_str(line);
        out.push('\n');
    }
    out.trim_matches('\n').to_string()
}

/// `text` cut into parts of about `size` characters, at line ends where it can.
pub fn parts(text: &str, size: usize) -> Vec<&str> {
    let mut out = vec![];
    let mut rest = text;
    while !rest.is_empty() {
        if rest.len() <= size {
            out.push(rest);
            break;
        }
        let mut cut = size;
        while !rest.is_char_boundary(cut) {
            cut -= 1;
        }
        // Back to the last line end in the second half of the part, so lines stay whole.
        if let Some(nl) = rest[..cut].rfind('\n').filter(|n| *n > size / 2) {
            cut = nl + 1;
        }
        out.push(&rest[..cut]);
        rest = &rest[cut..];
    }
    out
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use std::io::Write;

    /// A zip with these parts, stored or deflated.
    pub fn zip_of(files: &[(&str, &str)]) -> Vec<u8> {
        let mut w = zip::ZipWriter::new(Cursor::new(Vec::new()));
        for (name, body) in files {
            w.start_file(*name, zip::write::SimpleFileOptions::default()).unwrap();
            w.write_all(body.as_bytes()).unwrap();
        }
        w.finish().unwrap().into_inner()
    }

    #[test]
    fn plain_text_is_kept_and_binary_refused() {
        assert_eq!(text_of("notes.md", b"# Plan\r\n\r\n\r\n\r\n- one  \n").unwrap(), "# Plan\n\n- one");
        assert_eq!(text_of("x.csv", b"\xEF\xBB\xBFa,b\n1,2").unwrap(), "a,b\n1,2");
        assert!(text_of("blob.bin", &[0, 159, 146, 150]).unwrap_err().contains("isn't text"));
        assert!(text_of("shot.png", b"\x89PNG").unwrap_err().contains("picture"));
        assert!(text_of("old.doc", b"whatever").unwrap_err().contains(".docx"));
        assert!(text_of("empty.txt", b"  \n").unwrap_err().contains("empty"));
    }

    #[test]
    fn word_documents_read_as_paragraphs() {
        let doc = r#"<?xml version="1.0"?><w:document xmlns:w="x"><w:body>
            <w:p><w:r><w:t>Goal: </w:t></w:r><w:r><w:t xml:space="preserve">ship &amp; sell</w:t></w:r></w:p>
            <w:p><w:r><w:t>Users</w:t><w:tab/><w:t>1&#160;000</w:t><w:br/><w:t>by May</w:t></w:r></w:p>
            <w:tbl><w:tr><w:tc><w:p><w:r><w:t>Cell</w:t></w:r></w:p></w:tc></w:tr></w:tbl>
        </w:body></w:document>"#;
        let data = zip_of(&[("word/document.xml", doc), ("[Content_Types].xml", "<Types/>")]);
        assert_eq!(text_of("Brief.DOCX", &data).unwrap(), "Goal: ship & sell\nUsers\t1\u{a0}000\nby May\nCell");
        assert!(text_of("broken.docx", b"not a zip").unwrap_err().contains("damaged"));
        assert!(text_of("odd.docx", &zip_of(&[("other.xml", "<a/>")])).unwrap_err().contains("no document"));
    }

    #[test]
    fn slides_sheets_and_opendocument() {
        let slide = |t: &str| format!(r#"<p:sld><p:txBody><a:p><a:r><a:t>{t}</a:t></a:r></a:p></p:txBody></p:sld>"#);
        let (s1, s2, s10) = (slide("Intro"), slide("Roadmap"), slide("End"));
        let deck = zip_of(&[("ppt/slides/slide10.xml", &s10), ("ppt/slides/slide2.xml", &s2), ("ppt/slides/slide1.xml", &s1)]);
        assert_eq!(text_of("deck.pptx", &deck).unwrap(), "## Slide 1\n\nIntro\n\n## Slide 2\n\nRoadmap\n\n## Slide 3\n\nEnd");

        let book = zip_of(&[
            ("xl/workbook.xml", r#"<workbook><sheets><sheet name="Budget &amp; plan" sheetId="1" r:id="rId1"/></sheets></workbook>"#),
            ("xl/sharedStrings.xml", r#"<sst><si><t>Item</t></si><si><t>Cost</t></si><si><r><t>Ser</t></r><r><t>vers</t></r></si></sst>"#),
            (
                "xl/worksheets/sheet1.xml",
                r#"<worksheet><cols><col min="1"/></cols><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row><row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>120.5</v></c><c r="C2" t="inlineStr"><is><t>monthly</t></is></c></row><row r="3"/></sheetData></worksheet>"#,
            ),
        ]);
        assert_eq!(text_of("budget.xlsx", &book).unwrap(), "## Budget & plan\n\nItem\tCost\nServers\t120.5\tmonthly");

        let odt = zip_of(&[(
            "content.xml",
            r#"<office:document-content><office:automatic-styles><style:style/></office:automatic-styles><office:body><office:text><text:h>Title</text:h><text:p>One<text:s/>two<text:tab/>three</text:p><text:p>Next<text:line-break/>line</text:p></office:text></office:body></office:document-content>"#,
        )]);
        assert_eq!(text_of("spec.odt", &odt).unwrap(), "Title\nOne two\tthree\nNext\nline");
    }

    /// A one-page PDF that says `text` (Helvetica, plain ASCII), with a correct cross-reference table.
    pub fn pdf_of(text: &str) -> Vec<u8> {
        let stream = format!("BT /F1 12 Tf 72 720 Td ({text}) Tj ET");
        let objects = [
            "<< /Type /Catalog /Pages 2 0 R >>".to_string(),
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>".to_string(),
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>".to_string(),
            format!("<< /Length {} >>\nstream\n{stream}\nendstream", stream.len()),
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>".to_string(),
        ];
        let mut out = b"%PDF-1.4\n".to_vec();
        let mut offsets = vec![];
        for (i, o) in objects.iter().enumerate() {
            offsets.push(out.len());
            out.extend(format!("{} 0 obj\n{o}\nendobj\n", i + 1).as_bytes());
        }
        let xref = out.len();
        out.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objects.len() + 1).as_bytes());
        for o in offsets {
            out.extend(format!("{o:010} 00000 n \n").as_bytes());
        }
        out.extend(format!("trailer\n<< /Size {} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n", objects.len() + 1).as_bytes());
        out
    }

    #[test]
    fn pdfs_read_as_text() {
        assert_eq!(text_of("brief.pdf", &pdf_of("Launch the shop in May")).unwrap(), "Launch the shop in May");
        assert!(text_of("blank.pdf", &pdf_of("")).unwrap_err().contains("no text"));
    }

    #[test]
    fn a_broken_pdf_is_an_answer_not_a_crash() {
        let e = text_of("scan.pdf", b"%PDF-1.4 nonsense").unwrap_err();
        assert!(e.contains("PDF"), "{e}");
    }

    #[test]
    fn long_text_comes_in_parts_on_line_ends() {
        let text = "line one\nline two\nline three\n";
        let p = parts(text, 12);
        assert_eq!(p.concat(), text);
        assert_eq!(p[0], "line one\n");
        assert!(parts("", 10).is_empty());
        let wide = "é".repeat(10);
        assert_eq!(parts(&wide, 5).concat(), wide);
        assert_eq!(unescape("a &amp;&lt; &bogus; &#x41;&#66; & b"), "a &< &bogus; AB & b");
    }
}
