/**
 * PactFlow, the landing centerpiece: one looping, choreographed scene that
 * tells the true Unicity story of a Pact card in five acts.
 *
 *   Act 1 · Compose & seal, the card forms, the wallet key stamps it
 *   Act 2 · Prove uniqueness, only the card's fingerprint climbs the
 *                              aggregation tree; the chain answers one
 *                              question: "seen before?" → no.
 *   Act 3 · Travel, the card itself moves peer-to-peer, like
 *                              cash. It never lives on a ledger.
 *   Act 4 · Verify locally, the recipient's device re-checks everything.
 *   Act 5 · Settle, tokens and messages move wallet-to-wallet.
 *
 * Pure SVG + CSS keyframes on one shared 14s timeline. With reduced motion,
 * the scene renders as a complete static diagram.
 */
export function PactFlow() {
  return (
    <section aria-label="How a Pact moves through Unicity" className="pactflow">
      <svg className="pactflow-scene" role="img" viewBox="0 0 960 400" aria-hidden="true">
        {/* ── static rails ─────────────────────────────────────────────── */}
        {/* peer-to-peer path */}
        <path className="pf-rail" d="M150 258 C 320 292, 640 292, 810 258" fill="none" />
        <text className="pf-rail-label" textAnchor="middle" x="480" y="308">
          peer-to-peer · no ledger in the middle
        </text>

        {/* creator wallet */}
        <g className="pf-wallet">
          <rect height="84" rx="20" width="84" x="58" y="196" />
          <circle className="pf-wallet-dot" cx="100" cy="238" r="17" />
          <text textAnchor="middle" x="100" y="304">
            your wallet
          </text>
        </g>

        {/* recipient wallet */}
        <g className="pf-wallet">
          <rect height="84" rx="20" width="84" x="818" y="196" />
          <circle className="pf-wallet-dot" cx="860" cy="238" r="17" />
          <text textAnchor="middle" x="860" y="304">
            their wallet
          </text>
        </g>

        {/* wallet glows on settlement */}
        <circle className="pf-glow pf-glow-left" cx="100" cy="238" r="52" />
        <circle className="pf-glow pf-glow-right" cx="860" cy="238" r="52" />

        {/* ── Unicity aggregation tree (only the fingerprint goes up) ──── */}
        <g className="pf-tree">
          <text className="pf-tree-label" textAnchor="middle" x="480" y="26">
            Unicity · proof of uniqueness
          </text>
          {/* edges */}
          <path className="pf-edge pf-edge-a" d="M436 128 L458 96" fill="none" />
          <path className="pf-edge pf-edge-a" d="M524 128 L502 96" fill="none" />
          <path className="pf-edge pf-edge-b" d="M462 88 L476 60" fill="none" />
          <path className="pf-edge pf-edge-b" d="M498 88 L484 60" fill="none" />
          {/* leaves → mids → root */}
          <circle className="pf-node pf-leaf-a" cx="432" cy="134" r="7" />
          <circle className="pf-node pf-leaf-b" cx="528" cy="134" r="7" />
          <circle className="pf-node pf-mid-a" cx="460" cy="92" r="8" />
          <circle className="pf-node pf-mid-b" cx="500" cy="92" r="8" />
          <circle className="pf-node pf-root" cx="480" cy="52" r="11" />
          {/* the one question the chain answers */}
          <g className="pf-question">
            <rect height="30" rx="15" width="220" x="370" y="150" />
            <text textAnchor="middle" x="480" y="170">
              seen before? → no ✓
            </text>
          </g>
        </g>

        {/* hash fingerprint climbing the tree */}
        <circle className="pf-hash" cx="0" cy="0" r="5" />

        {/* ── the card (composes, gets sealed, travels) ────────────────── */}
        <g className="pf-card-track">
          <g className="pf-card">
            <rect className="pf-card-paper" height="118" rx="12" width="172" x="152" y="118" />
            <rect className="pf-card-accent" height="4" rx="2" width="172" x="152" y="118" />
            {/* content forms line by line */}
            <rect className="pf-line pf-line-1" height="9" rx="4.5" width="98" x="168" y="140" />
            <rect className="pf-line pf-line-2" height="6" rx="3" width="128" x="168" y="160" />
            <rect className="pf-line pf-line-3" height="6" rx="3" width="112" x="168" y="173" />
            <g className="pf-chip">
              <rect height="18" rx="9" width="72" x="168" y="196" />
              <text textAnchor="middle" x="204" y="209">
                2.5 UCT
              </text>
            </g>
            {/* signature squiggle */}
            <path
              className="pf-signature"
              d="M250 209 q 8 -9 14 0 q 5 7 12 -2 q 6 -7 12 1"
              fill="none"
            />
            {/* wax seal */}
            <g className="pf-seal">
              <circle cx="300" cy="146" r="15" />
              <circle className="pf-seal-ring" cx="300" cy="146" fill="none" r="9.5" />
              <text textAnchor="middle" x="300" y="151">
                P
              </text>
            </g>
            {/* uniqueness ribbon */}
            <g className="pf-unique">
              <rect height="20" rx="10" width="76" x="248" y="196" />
              <text textAnchor="middle" x="286" y="210">
                unique ✓
              </text>
            </g>
            {/* local verification, on the recipient side */}
            <g className="pf-check pf-check-1">
              <text x="168" y="146">✓ payload intact</text>
            </g>
            <g className="pf-check pf-check-2">
              <text x="168" y="166">✓ signature valid</text>
            </g>
            <g className="pf-check pf-check-3">
              <text x="168" y="186">✓ never seen before</text>
            </g>
            <g className="pf-verified">
              <rect height="22" rx="11" width="128" x="172" y="198" />
              <text textAnchor="middle" x="236" y="213">
                VERIFIED LOCALLY
              </text>
            </g>
          </g>
        </g>

        {/* ── settlement: tokens one way, delivery the other ───────────── */}
        <circle className="pf-coin pf-coin-1" cx="0" cy="0" r="7" />
        <circle className="pf-coin pf-coin-2" cx="0" cy="0" r="7" />
        <g className="pf-envelope">
          <rect height="16" rx="4" width="24" x="-12" y="-8" />
          <path d="M-12 -8 L0 2 L12 -8" fill="none" />
        </g>
      </svg>

      {/* ── synced captions ──────────────────────────────────────────────── */}
      <div aria-hidden="true" className="pactflow-captions">
        <p className="pf-cap pf-cap-1">
          <strong>01</strong> First it's just a promise you sign with your wallet.
        </p>
        <p className="pf-cap pf-cap-2">
          <strong>02</strong> Only a fingerprint of it reaches the chain, which checks if it was used before.
        </p>
        <p className="pf-cap pf-cap-3">
          <strong>03</strong> The card itself goes from you to them, the way you'd pass someone cash.
        </p>
        <p className="pf-cap pf-cap-4">
          <strong>04</strong> Their device checks the whole thing over, so nobody has to take your word for it.
        </p>
        <p className="pf-cap pf-cap-5">
          <strong>05</strong> And the payment lands, straight from your wallet to theirs.
        </p>
      </div>
    </section>
  )
}
