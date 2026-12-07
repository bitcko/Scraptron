//! Two-factor sign-in codes from an authenticator app (TOTP, RFC 6238: HMAC-SHA1, 30 s, 6 digits),
//! and one-time recovery codes.

use hmac::{Hmac, Mac};
use sha1::Sha1;

pub const STEP: u64 = 30;
const ALPHABET: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/// A new 20-byte secret.
pub fn new_secret() -> Vec<u8> {
    use rand::RngCore;
    let mut s = vec![0u8; 20];
    rand::thread_rng().fill_bytes(&mut s);
    s
}

pub fn base32(bytes: &[u8]) -> String {
    let mut out = String::new();
    let (mut buf, mut bits) = (0u32, 0u32);
    for b in bytes {
        buf = (buf << 8) | *b as u32;
        bits += 8;
        while bits >= 5 {
            out.push(ALPHABET[((buf >> (bits - 5)) & 31) as usize] as char);
            bits -= 5;
        }
    }
    if bits > 0 {
        out.push(ALPHABET[((buf << (5 - bits)) & 31) as usize] as char);
    }
    out
}

pub fn from_base32(s: &str) -> Option<Vec<u8>> {
    let (mut buf, mut bits, mut out) = (0u32, 0u32, Vec::new());
    for c in s.trim().trim_end_matches('=').bytes() {
        let v = ALPHABET.iter().position(|a| *a == c.to_ascii_uppercase())? as u32;
        buf = (buf << 5) | v;
        bits += 5;
        if bits >= 8 {
            out.push((buf >> (bits - 8)) as u8);
            bits -= 8;
        }
    }
    Some(out)
}

/// The code for time step `step`.
pub fn code_at(secret: &[u8], step: u64) -> u32 {
    let mut mac = Hmac::<Sha1>::new_from_slice(secret).expect("any key length");
    mac.update(&step.to_be_bytes());
    let h = mac.finalize().into_bytes();
    let o = (h[19] & 0x0f) as usize;
    let n = ((h[o] as u32 & 0x7f) << 24) | ((h[o + 1] as u32) << 16) | ((h[o + 2] as u32) << 8) | h[o + 3] as u32;
    n % 1_000_000
}

pub fn now_step() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs() / STEP).unwrap_or(0)
}

/// The step `code` belongs to (now, or one step either side for clock drift), if it is later than
/// `last_used` (so each code works once).
pub fn verify(secret: &[u8], code: &str, now: u64, last_used: u64) -> Option<u64> {
    let code = code.trim().replace(' ', "");
    if code.len() != 6 || !code.chars().all(|c| c.is_ascii_digit()) {
        return None;
    }
    let want: u32 = code.parse().ok()?;
    [now.saturating_sub(1), now, now + 1].into_iter().find(|s| *s > last_used && code_at(secret, *s) == want)
}

/// The `otpauth://` link an authenticator app reads from the QR code.
pub fn uri(secret: &[u8], account: &str, issuer: &str) -> String {
    let enc = |s: &str| s.bytes().map(|b| if b.is_ascii_alphanumeric() || b"-._~@".contains(&b) { (b as char).to_string() } else { format!("%{b:02X}") }).collect::<String>();
    format!("otpauth://totp/{}:{}?secret={}&issuer={}&algorithm=SHA1&digits=6&period=30", enc(issuer), enc(account), base32(secret), enc(issuer))
}

/// The QR code for `text`, as an SVG document.
pub fn qr_svg(text: &str) -> String {
    match qrcode::QrCode::new(text.as_bytes()) {
        Ok(q) => q.render::<qrcode::render::svg::Color>().min_dimensions(200, 200).quiet_zone(true).build(),
        Err(_) => String::new(),
    }
}

/// Ten recovery codes like `k3f9-2mqd`, for when the phone is lost. Each works once.
pub fn recovery_codes() -> Vec<String> {
    use rand::Rng;
    const A: &[u8] = b"abcdefghjkmnpqrstuvwxyz23456789";
    let mut r = rand::thread_rng();
    (0..10)
        .map(|_| {
            let part = |r: &mut rand::rngs::ThreadRng| (0..4).map(|_| A[r.gen_range(0..A.len())] as char).collect::<String>();
            format!("{}-{}", part(&mut r), part(&mut r))
        })
        .collect()
}

/// How a recovery code is stored and compared (case and dashes don't matter).
pub fn recovery_hash(code: &str) -> String {
    let norm: String = code.trim().to_lowercase().chars().filter(|c| c.is_ascii_alphanumeric()).collect();
    crate::auth::sha256_hex(&norm)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rfc6238_vectors() {
        // RFC 6238 appendix B, SHA-1, last 6 of the 8 digits.
        let key = b"12345678901234567890";
        assert_eq!(code_at(key, 59 / STEP), 287_082);
        assert_eq!(code_at(key, 1_111_111_109 / STEP), 81_804);
        assert_eq!(code_at(key, 1_234_567_890 / STEP), 5_924);
    }

    #[test]
    fn verifies_once_with_drift() {
        let key = new_secret();
        let now = 1000;
        let code = format!("{:06}", code_at(&key, now - 1));
        assert_eq!(verify(&key, &code, now, 0), Some(now - 1));
        assert_eq!(verify(&key, &code, now, now - 1), None, "a used code is refused");
        assert_eq!(verify(&key, "12345", now, 0), None);
        assert_eq!(verify(&key, &format!("{:06}", code_at(&key, now - 5)), now, 0), None, "too old");
    }

    #[test]
    fn base32_and_uri() {
        assert_eq!(base32(b"12345678901234567890"), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(from_base32("GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ").unwrap(), b"12345678901234567890");
        let u = uri(b"12345678901234567890", "sara@example.com", "Scraptron");
        assert!(u.starts_with("otpauth://totp/Scraptron:sara@example.com?secret=GEZD"));
        assert!(qr_svg(&u).contains("<svg"));
    }

    #[test]
    fn recovery_codes_normalise() {
        let c = recovery_codes();
        assert_eq!(c.len(), 10);
        assert_eq!(recovery_hash(&c[0]), recovery_hash(&c[0].to_uppercase().replace('-', " ")));
    }
}
