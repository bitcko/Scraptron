import type { ReactNode } from 'react'
import { type Block, type Inline } from '@/lib/docs/markdown'
import { mediaExists, shotFile, videoCaptions, videoFile, videoPoster, webpSize } from '@/lib/docs/load'
import { CopyCode } from '../copy-code'

/** A docs page's blocks as React nodes. Nothing from a page is ever put in as HTML. */
export function DocBlocks({ blocks }: { blocks: readonly Block[] }) {
  return <>{blocks.map((b, i) => <DocBlock key={i} b={b} />)}</>
}

function DocBlock({ b }: { b: Block }) {
  switch (b.k) {
    case 'h':
      return b.level === 2
        ? <h2 id={b.id} className="doc-h2"><a href={`#${b.id}`}>{b.text}</a></h2>
        : <h3 id={b.id} className="doc-h3">{b.text}</h3>
    case 'p':
      return <p>{nodes(b.inline)}</p>
    case 'list': {
      const items = b.items.map((it, i) => <li key={i}>{nodes(it)}</li>)
      return b.ordered ? <ol className="doc-list">{items}</ol> : <ul className="doc-list">{items}</ul>
    }
    case 'code':
      return <CopyCode code={b.body} />
    case 'table':
      return (
        <div className="doc-table-wrap">
          <table className="doc-table">
            <thead><tr>{b.head.map((c, i) => <th key={i} scope="col">{nodes(c)}</th>)}</tr></thead>
            <tbody>{b.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{nodes(c)}</td>)}</tr>)}</tbody>
          </table>
        </div>
      )
    case 'note':
      return (
        <aside className={`doc-note doc-note-${b.kind}`}>
          <strong>{b.kind === 'warning' ? 'Warning' : b.kind === 'tip' ? 'Tip' : 'Note'}</strong>
          <p>{nodes(b.inline)}</p>
        </aside>
      )
    case 'shot':
      return <Shot name={b.name} alt={b.alt} />
    case 'video':
      return <Video name={b.name} title={b.title} />
  }
}

/** A screenshot, or until it is taken, a placeholder that says what it will show. */
function Shot({ name, alt }: { name: string; alt: string }) {
  const src = shotFile(name)
  if (!mediaExists(src)) {
    return (
      <figure className="doc-media doc-media-missing" data-shot={name}>
        <div className="doc-media-frame" role="img" aria-label={`Screenshot coming: ${alt}`}><span>Screenshot coming</span></div>
        <figcaption>{alt}</figcaption>
      </figure>
    )
  }
  return (
    <figure className="doc-media">
      <a href={src} className="doc-media-frame">
        <img src={src} alt={alt} loading="lazy" decoding="async" {...webpSize(src)} />
      </a>
      <figcaption>{alt}</figcaption>
    </figure>
  )
}

/**
 * A demo video with controls (never autoplay), or a placeholder until it is recorded. Its captions are
 * burned into the picture; the caption track is there for those who want them as text, so it starts off.
 */
function Video({ name, title }: { name: string; title: string }) {
  const src = videoFile(name)
  if (!mediaExists(src)) {
    return (
      <figure className="doc-media doc-media-missing" data-video={name}>
        <div className="doc-media-frame" role="img" aria-label={`Video coming: ${title}`}><span>Video coming</span></div>
        <figcaption>{title}</figcaption>
      </figure>
    )
  }
  const captions = videoCaptions(name)
  const poster = videoPoster(name)
  const size = webpSize(poster)
  return (
    <figure className="doc-media">
      <div className="doc-media-frame">
        <video controls preload="none" playsInline poster={mediaExists(poster) ? poster : undefined} aria-label={title} {...size}>
          <source src={src} type="video/mp4" />
          {mediaExists(captions) && <track kind="captions" src={captions} srcLang="en" label="English" />}
        </video>
      </div>
      <figcaption>{title}</figcaption>
    </figure>
  )
}

function nodes(list: readonly Inline[]): ReactNode[] {
  return list.map((n, i) => {
    switch (n.k) {
      case 'text':
        return n.text
      case 'code':
        return <code key={i}>{n.text}</code>
      case 'strong':
        return <strong key={i}>{nodes(n.children)}</strong>
      case 'em':
        return <em key={i}>{nodes(n.children)}</em>
      case 'link': {
        const outside = n.href.startsWith('https://')
        return <a key={i} href={n.href} {...(outside ? { rel: 'noopener noreferrer', target: '_blank' } : {})}>{nodes(n.children)}</a>
      }
    }
  })
}
