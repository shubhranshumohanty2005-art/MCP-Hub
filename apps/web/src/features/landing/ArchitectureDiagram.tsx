export function ArchitectureDiagram() {
  return (
    <div>
      <div
        className="arch-frame"
        role="region"
        aria-label="System architecture diagram (scroll horizontally on small screens)"
      >
        <div className="arch-svg-wrap">
          <svg
            viewBox="0 0 960 410"
            role="img"
            aria-label="MCP Hub architecture diagram showing data plane, control plane, AI service, storage, and observability"
          >
            <title>MCP Hub System Architecture</title>
            <desc>
              AI Agents call apps/proxy on port 4100, which checks packages/policy-engine and
              services/ai on port 8000 before forwarding to Docker SandboxRunner containers (egress
              only to infra/sinkhole) or approved HTTP MCP servers. Users access apps/web on port
              5173 talking to apps/api on port 4000, which enqueues BullMQ scan jobs via Redis on
              port 6379 to apps/worker. Persistent data lives in MongoDB, Qdrant, and MLflow, and
              Prometheus scrapes metrics for Grafana.
            </desc>

            <defs>
              <marker
                id="arch-arrow"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--border-strong)" />
              </marker>
              <marker
                id="arch-arrow-accent"
                viewBox="0 0 10 10"
                refX="9"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 1 L 10 5 L 0 9 z" fill="var(--color-accent)" />
              </marker>
            </defs>

            {/* Zone backdrop rectangles */}
            <rect
              x="12"
              y="12"
              width="936"
              height="118"
              rx="8"
              fill="var(--bg-surface)"
              stroke="var(--border-default)"
              strokeDasharray="4 4"
            />
            <text
              x="24"
              y="30"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
              fontWeight="600"
            >
              RUNTIME PROXY &amp; SANDBOX EXECUTION
            </text>

            <rect
              x="12"
              y="144"
              width="936"
              height="122"
              rx="8"
              fill="var(--bg-surface)"
              stroke="var(--border-default)"
              strokeDasharray="4 4"
            />
            <text
              x="24"
              y="162"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
              fontWeight="600"
            >
              CONSOLE, API &amp; ASYNC SCANNING
            </text>

            <rect
              x="12"
              y="280"
              width="936"
              height="118"
              rx="8"
              fill="var(--bg-surface)"
              stroke="var(--border-default)"
              strokeDasharray="4 4"
            />
            <text
              x="24"
              y="298"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
              fontWeight="600"
            >
              DATA, AI/ML &amp; OBSERVABILITY (LOCALHOST-BOUND)
            </text>

            {/* Row 1: Agent -> Proxy -> Sandbox -> Sinkhole / HTTP */}
            <rect
              x="28"
              y="48"
              width="146"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="40"
              y="72"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              AI Agent
            </text>
            <text
              x="40"
              y="90"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              Hashed API key
            </text>

            <rect
              x="220"
              y="48"
              width="180"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--color-accent)"
              strokeWidth="1.25"
            />
            <text
              x="232"
              y="72"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              apps/proxy (:4100)
            </text>
            <text
              x="232"
              y="90"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              Hash + policy + audit
            </text>

            <rect
              x="448"
              y="48"
              width="154"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="460"
              y="72"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              policy-engine
            </text>
            <text
              x="460"
              y="90"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              Deny wins · default deny
            </text>

            <rect
              x="646"
              y="44"
              width="154"
              height="72"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--risk-safe)"
            />
            <text
              x="658"
              y="66"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              Docker Sandbox
            </text>
            <text
              x="658"
              y="82"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              Non-root · seccomp
            </text>
            <text
              x="658"
              y="98"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              RO rootfs · CapDrop
            </text>

            <rect
              x="832"
              y="48"
              width="102"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--risk-high)"
            />
            <text
              x="844"
              y="72"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="11"
              fontWeight="600"
            >
              Sinkhole
            </text>
            <text
              x="844"
              y="90"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="9"
            >
              Egress only
            </text>

            {/* Row 1 Arrows */}
            <line
              x1="174"
              y1="79"
              x2="218"
              y2="79"
              stroke="var(--color-accent)"
              strokeWidth="1.5"
              markerEnd="url(#arch-arrow-accent)"
            />
            <text
              x="196"
              y="72"
              textAnchor="middle"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="9"
            >
              /mcp
            </text>

            <line
              x1="400"
              y1="79"
              x2="446"
              y2="79"
              stroke="var(--border-strong)"
              strokeWidth="1.5"
              markerEnd="url(#arch-arrow)"
            />
            <path
              d="M 310 48 L 310 38 L 723 38 L 723 42"
              fill="none"
              stroke="var(--border-strong)"
              strokeWidth="1.25"
              markerEnd="url(#arch-arrow)"
            />
            <text
              x="516"
              y="34"
              textAnchor="middle"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="9"
            >
              stdio via SandboxRunner (or approved HTTP upstream)
            </text>
            <line
              x1="800"
              y1="79"
              x2="830"
              y2="79"
              stroke="var(--risk-high)"
              strokeWidth="1.25"
              strokeDasharray="3 3"
              markerEnd="url(#arch-arrow)"
            />

            {/* Row 2: Browser -> Web -> API -> Redis -> Worker -> Risk Engine */}
            <rect
              x="28"
              y="182"
              width="146"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="40"
              y="206"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              apps/web (:5173)
            </text>
            <text
              x="40"
              y="224"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              React + Vite console
            </text>

            <rect
              x="220"
              y="182"
              width="180"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--color-accent)"
              strokeWidth="1.25"
            />
            <text
              x="232"
              y="206"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              apps/api (:4000)
            </text>
            <text
              x="232"
              y="224"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              REST + Firebase + /ws
            </text>

            <rect
              x="448"
              y="182"
              width="154"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="460"
              y="206"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              Redis (:6379)
            </text>
            <text
              x="460"
              y="224"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              BullMQ + Pub/Sub + OTP
            </text>

            <rect
              x="646"
              y="182"
              width="154"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="658"
              y="206"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              apps/worker
            </text>
            <text
              x="658"
              y="224"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              Semgrep · Trivy · OSV
            </text>

            <rect
              x="832"
              y="182"
              width="102"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="844"
              y="206"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="11"
              fontWeight="600"
            >
              risk-engine
            </text>
            <text
              x="844"
              y="224"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="9"
            >
              0..100 score
            </text>

            {/* Row 2 Arrows */}
            <line
              x1="174"
              y1="213"
              x2="218"
              y2="213"
              stroke="var(--color-accent)"
              strokeWidth="1.5"
              markerEnd="url(#arch-arrow-accent)"
            />
            <text
              x="196"
              y="206"
              textAnchor="middle"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="9"
            >
              REST/WS
            </text>

            <line
              x1="400"
              y1="213"
              x2="446"
              y2="213"
              stroke="var(--border-strong)"
              strokeWidth="1.5"
              markerEnd="url(#arch-arrow)"
            />
            <line
              x1="602"
              y1="213"
              x2="644"
              y2="213"
              stroke="var(--border-strong)"
              strokeWidth="1.5"
              markerEnd="url(#arch-arrow)"
            />
            <line
              x1="800"
              y1="213"
              x2="830"
              y2="213"
              stroke="var(--border-strong)"
              strokeWidth="1.5"
              markerEnd="url(#arch-arrow)"
            />

            {/* Cross-plane links */}
            <line
              x1="723"
              y1="182"
              x2="723"
              y2="118"
              stroke="var(--border-strong)"
              strokeWidth="1.25"
              strokeDasharray="3 3"
              markerEnd="url(#arch-arrow)"
            />
            <text
              x="731"
              y="152"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="9"
            >
              fuzz
            </text>
            <line
              x1="350"
              y1="110"
              x2="495"
              y2="180"
              stroke="var(--border-strong)"
              strokeWidth="1.1"
              strokeDasharray="3 3"
              markerEnd="url(#arch-arrow)"
            />

            {/* Row 3: MongoDB, AI Service, Qdrant, MLflow, LLM, Prom/Grafana */}
            <rect
              x="28"
              y="316"
              width="160"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="40"
              y="340"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              MongoDB (:27017)
            </text>
            <text
              x="40"
              y="358"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              12 cols + audit_log
            </text>

            <rect
              x="220"
              y="316"
              width="180"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="232"
              y="340"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              services/ai (:8000)
            </text>
            <text
              x="232"
              y="358"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              FastAPI · DistilBERT
            </text>

            <rect
              x="434"
              y="316"
              width="128"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="446"
              y="340"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              Qdrant (:6333)
            </text>
            <text
              x="446"
              y="358"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              384-dim vectors
            </text>

            <rect
              x="582"
              y="316"
              width="126"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="594"
              y="340"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              MLflow (:5000)
            </text>
            <text
              x="594"
              y="358"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              Experiment tracking
            </text>

            <rect
              x="728"
              y="316"
              width="206"
              height="62"
              rx="6"
              fill="var(--bg-raised)"
              stroke="var(--border-default)"
            />
            <text
              x="740"
              y="340"
              fill="var(--text-primary)"
              fontFamily="var(--font-sans)"
              fontSize="12"
              fontWeight="600"
            >
              Prometheus → Grafana
            </text>
            <text
              x="740"
              y="358"
              fill="var(--text-muted)"
              fontFamily="var(--font-mono)"
              fontSize="10"
            >
              :9090 scrapes · :3000 UI
            </text>

            {/* Row 3 links */}
            <line
              x1="250"
              y1="244"
              x2="120"
              y2="314"
              stroke="var(--border-strong)"
              strokeWidth="1.2"
              markerEnd="url(#arch-arrow)"
            />
            <line
              x1="310"
              y1="244"
              x2="310"
              y2="314"
              stroke="var(--border-strong)"
              strokeWidth="1.2"
              markerEnd="url(#arch-arrow)"
            />
            <line
              x1="400"
              y1="347"
              x2="432"
              y2="347"
              stroke="var(--border-strong)"
              strokeWidth="1.2"
              markerEnd="url(#arch-arrow)"
            />
            <line
              x1="400"
              y1="364"
              x2="580"
              y2="364"
              stroke="var(--border-strong)"
              strokeWidth="1.1"
              strokeDasharray="3 3"
              markerEnd="url(#arch-arrow)"
            />
            <line
              x1="310"
              y1="110"
              x2="195"
              y2="314"
              stroke="var(--border-strong)"
              strokeWidth="1"
              strokeDasharray="2 4"
              markerEnd="url(#arch-arrow)"
            />
            <line
              x1="690"
              y1="244"
              x2="360"
              y2="314"
              stroke="var(--border-strong)"
              strokeWidth="1.1"
              strokeDasharray="3 3"
              markerEnd="url(#arch-arrow)"
            />
          </svg>
        </div>
      </div>

      <div className="arch-zones" aria-label="Trust zones summary">
        <div className="arch-zone-card">
          <span className="arch-zone-code">ZONE 0</span>
          <span className="arch-zone-name">Untrusted External</span>
          <span className="arch-zone-desc">
            Imported Git repos, manifests, tool definitions, tool responses, external internet.
          </span>
        </div>
        <div className="arch-zone-card">
          <span className="arch-zone-code">ZONE 1</span>
          <span className="arch-zone-name">Sandbox DMZ</span>
          <span className="arch-zone-desc">
            Non-root Docker containers, RO rootfs, seccomp, egress limited to logging sinkhole.
          </span>
        </div>
        <div className="arch-zone-card">
          <span className="arch-zone-code">ZONE 2</span>
          <span className="arch-zone-name">Control &amp; Enforcement</span>
          <span className="arch-zone-desc">
            Proxy, Worker, API, and FastAPI AI service (no LLM tool-calling, delimited prompts).
          </span>
        </div>
        <div className="arch-zone-card">
          <span className="arch-zone-code">ZONE 3</span>
          <span className="arch-zone-name">Data Plane</span>
          <span className="arch-zone-desc">
            MongoDB, Redis, Qdrant, and MLflow bound to 127.0.0.1 with authenticated access.
          </span>
        </div>
      </div>
    </div>
  );
}
