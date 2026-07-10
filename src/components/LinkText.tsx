import { linkLabel, splitLinks } from '../lib/linkify'

type LinkTextProps = {
  text: string
  className?: string
}

/**
 * Renders free text with any https links turned into elegant, clickable
 * link chips: a bronze pill showing the destination's domain with an ↗ mark,
 * full URL on hover. Pure React elements — text is escaped by React and only
 * parser-validated https URLs ever become anchors.
 */
export function LinkText({ text, className }: LinkTextProps) {
  const segments = splitLinks(text)

  return (
    <p className={className}>
      {segments.map((segment, index) =>
        segment.kind === 'url' ? (
          <a
            className="link-chip"
            href={segment.value}
            key={`${index}-${segment.value}`}
            rel="noopener noreferrer"
            target="_blank"
            title={segment.value}
          >
            <span aria-hidden="true" className="link-chip-glyph">
              ↗
            </span>
            {linkLabel(segment.value)}
          </a>
        ) : (
          <span key={index}>{segment.value}</span>
        ),
      )}
    </p>
  )
}
