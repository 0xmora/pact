import type { SphereConnect } from '../hooks/useSphereConnect'
import { TEMPLATES } from '../lib/templates'
import { PactFlow } from './PactFlow'

type LandingProps = {
  sphere: SphereConnect
  onEnterApp: () => void
  onCreate: () => void
}

const unicityLinks = [
  { label: 'unicity.network', url: 'https://www.unicity.network' },
  { label: 'Sphere wallet', url: 'https://sphere.unicity.network' },
  { label: 'GitHub', url: 'https://github.com/unicitynetwork' },
  { label: 'Whitepaper', url: 'https://github.com/unicitynetwork/whitepaper' },
  { label: 'Execution-layer paper', url: 'https://arxiv.org/abs/2606.02181' },
]

export function Landing({ sphere, onEnterApp, onCreate }: LandingProps) {
  return (
    <div className="landing">
      {/* ── Hero ──────────────────────────────────────────────────────── */}
      <section className="landing-hero solo">
        <p className="landing-eyebrow">Built on Unicity · Sphere-native</p>
        <h1>
          A Pact for any <em className="ink-flourish">Web3 action</em>.
        </h1>
        <p className="landing-lede">
          Say you're running a giveaway, or selling five whitelist spots, or you want a real
          message to reach someone who ignores most of their DMs. Each of those becomes a single
          card you sign with your wallet, and whatever's owed moves straight from one wallet to
          the other. Nobody sits in the middle taking a cut.
        </p>
        <div className="landing-cta-row">
          <button className="create-button" type="button" onClick={onCreate}>
            + Create a Pact
          </button>
          {!sphere.isConnected ? (
            <button
              className="connect-button large"
              disabled={sphere.isConnecting || sphere.isAutoConnecting}
              type="button"
              onClick={() => void sphere.connect()}
            >
              {sphere.isConnecting ? 'Connecting…' : 'Connect Sphere'}
            </button>
          ) : null}
          <button className="secondary-button" type="button" onClick={onEnterApp}>
            Browse pacts →
          </button>
        </div>
      </section>

      {/* ── The life of a Pact, animated true to Unicity ──────────────── */}
      <PactFlow />

      {/* ── Template strip ────────────────────────────────────────────── */}
      <section className="landing-templates">
        <h2>There's a template for most things. If not, you make one.</h2>
        <div className="template-strip">
          {TEMPLATES.map((template) => (
            <span className={`strip-chip ${template.type}`} key={template.id}>
              {template.name}
            </span>
          ))}
          <span className="strip-chip blank">Blank Pact</span>
        </div>
      </section>

      {/* ── Why Unicity ───────────────────────────────────────────────── */}
      <section className="landing-unicity">
        <a
          aria-label="Unicity network"
          className="unicity-mark"
          href="https://www.unicity.network"
          rel="noopener noreferrer"
          target="_blank"
        >
          <img alt="Unicity" src="/unicity-logo.png" />
        </a>
        <h2>Why this only works on Unicity</h2>
        <p className="unicity-lede">
          Most blockchains keep everyone's money in one shared ledger. Unicity doesn't. Here a
          token is a file you hold, closer to a banknote in your pocket. You pass it to someone,
          they check it's good, and that's the end of it. The chain answers a single question:{' '}
          <em>has this been spent already?</em> The rest happens on your own device.
        </p>
        <div className="unicity-grid">
          <div className="unicity-point">
            <strong>Check it yourself</strong>
            <p>
              You don't have to take our word for anything. Your device looks over each card and
              each signature on its own, the way you'd hold a bill up to the light.
            </p>
          </div>
          <div className="unicity-point">
            <strong>Fast, the way cash is fast</strong>
            <p>
              The reward or the payment just shows up, usually in about a second. No fees to
              argue over, and no one in between keeping tabs on what moved.
            </p>
          </div>
          <div className="unicity-point">
            <strong>Straight between the two of you</strong>
            <p>
              The money, the messages, the proof that someone did their part. It all moves wallet
              to wallet through Sphere. Pact runs no server and keeps no keys, and it never sees
              your money.
            </p>
          </div>
          <div className="unicity-point">
            <strong>Agents can use it too</strong>
            <p>
              On Unicity an AI agent has its own wallet and can show exactly what it did. So a
              card here isn't only for people. An agent can read one, decide it's legit, and
              settle it without anyone stepping in.
            </p>
          </div>
        </div>
      </section>

      {/* ── Trust ─────────────────────────────────────────────────────── */}
      <section className="landing-trust">
        <div className="trust-item">
          <strong>A signature, not a screenshot</strong>
          <p>Each card carries a real signature from the wallet that made it, checked again every time someone opens it.</p>
        </div>
        <div className="trust-item">
          <strong>You're the one who approves</strong>
          <p>Nothing moves, gets paid, or gets signed until your wallet asks you and you tap yes.</p>
        </div>
        <div className="trust-item">
          <strong>We never hold your money</strong>
          <p>Pact keeps no keys and no funds. It's the paper the deal is written on. Unicity handles the money part.</p>
        </div>
      </section>

      <footer className="landing-footer">
        <div className="footer-brand">
          <img alt="" src="/pact-logo.svg" />
          <span>Pact · signed conditional cards</span>
          <span aria-hidden="true" className="footer-dot">·</span>
          <a
            aria-label="Unicity network"
            className="footer-unicity"
            href="https://www.unicity.network"
            rel="noopener noreferrer"
            target="_blank"
          >
            <span>built on</span>
            <img alt="Unicity" src="/unicity-logo.png" />
          </a>
        </div>
        <nav aria-label="Unicity resources" className="footer-links">
          {unicityLinks.map((link) => (
            <a href={link.url} key={link.url} rel="noopener noreferrer" target="_blank">
              {link.label}
            </a>
          ))}
        </nav>
        <p className="footer-credit">
          created with <span aria-label="love" className="credit-heart">♥</span> by{' '}
          <a href="https://x.com/0XM0RA" rel="noopener noreferrer" target="_blank">
            @0XM0RA
          </a>
        </p>
      </footer>
    </div>
  )
}
