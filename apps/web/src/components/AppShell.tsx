import { useMemo, useState, type ReactNode } from "react";
import { Link, NavLink, useNavigate } from "react-router-dom";
import {
  Bell,
  Bot,
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  GitFork,
  LayoutDashboard,
  LogOut,
  Menu,
  Moon,
  ScrollText,
  Search,
  Server,
  Settings,
  Shield,
  ShieldCheck,
  Sun,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { useTheme } from "../context/ThemeContext";
import { useHubEvents } from "../hooks/useHubEvents";
import { useHotkeys } from "../hooks/useHotkeys";
import { useApprovals, useServers } from "../lib/api/hooks";

const NAV_ITEMS = [
  { to: "/app", label: "Dashboard", Icon: LayoutDashboard, end: true },
  { to: "/app/registry", label: "Registry", Icon: Server },
  { to: "/app/graph", label: "Permission Graph", Icon: GitFork },
  { to: "/app/policies", label: "Policies", Icon: ShieldCheck },
  { to: "/app/approvals", label: "Approvals", Icon: CheckSquare, badgeKey: "approvals" as const },
  { to: "/app/traces", label: "Traces & Audit", Icon: ScrollText },
  { to: "/app/assistant", label: "Assistant", Icon: Bot },
  { to: "/app/settings", label: "Settings", Icon: Settings },
];

const CONN_LABEL = {
  connected: "Live",
  connecting: "Connecting",
  reconnecting: "Reconnecting",
  disconnected: "Offline",
  auth_error: "Auth Error",
} as const;

export function AppShell({ children }: { children: ReactNode }) {
  const { profile, signOut } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { connectionState } = useHubEvents();
  const navigate = useNavigate();

  const [collapsed, setCollapsed] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState("");
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  const pendingApprovals = useApprovals({ status: "pending", limit: 1 });
  const pendingCount = pendingApprovals.data?.total ?? 0;

  const paletteServers = useServers({ q: paletteQuery.trim() || undefined, limit: 6 });

  useHotkeys({
    onCommandPalette: () => {
      setPaletteOpen((v) => !v);
      setPaletteQuery("");
    },
    onEscape: () => {
      setPaletteOpen(false);
      setUserMenuOpen(false);
      setMobileOpen(false);
    },
  });

  const filteredNav = useMemo(() => {
    const q = paletteQuery.trim().toLowerCase();
    if (!q) return NAV_ITEMS;
    return NAV_ITEMS.filter((item) => item.label.toLowerCase().includes(q));
  }, [paletteQuery]);

  const jump = (path: string) => {
    setPaletteOpen(false);
    setMobileOpen(false);
    navigate(path);
  };

  return (
    <div className={`app-shell ${collapsed ? "sidebar-collapsed" : ""}`}>
      {mobileOpen ? (
        <div className="mobile-backdrop" onClick={() => setMobileOpen(false)} aria-hidden="true" />
      ) : null}

      <aside
        className={`sidebar ${mobileOpen ? "mobile-open" : ""}`}
        aria-label="Primary navigation"
      >
        <Link
          to="/app"
          className="sidebar-brand"
          style={{ color: "var(--text-primary)", textDecoration: "none" }}
        >
          <span className="sidebar-brand-mark" aria-hidden="true">
            <Shield size={14} />
          </span>
          {!collapsed || mobileOpen ? <span className="sidebar-brand-text">MCP Hub</span> : null}
        </Link>

        <nav className="sidebar-nav">
          {!collapsed || mobileOpen ? (
            <span className="sidebar-group-label">Security Console</span>
          ) : null}
          {NAV_ITEMS.map(({ to, label, Icon, end, badgeKey }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              title={collapsed && !mobileOpen ? label : undefined}
              className={({ isActive }) => `nav-item ${isActive ? "active" : ""}`}
              onClick={() => setMobileOpen(false)}
            >
              <Icon size={16} aria-hidden="true" style={{ flexShrink: 0 }} />
              {!collapsed || mobileOpen ? <span>{label}</span> : null}
              {badgeKey === "approvals" && pendingCount > 0 && (!collapsed || mobileOpen) ? (
                <span className="nav-badge" aria-label={`${pendingCount} pending approvals`}>
                  {pendingCount}
                </span>
              ) : null}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-footer">
          <button
            type="button"
            className="btn btn-ghost btn-icon"
            onClick={() => setCollapsed((c) => !c)}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
          >
            {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
          </button>
        </div>
      </aside>

      <div className="main-column">
        <header className="topbar">
          <div className="topbar-left">
            <button
              type="button"
              className="btn btn-ghost btn-icon mobile-menu-btn"
              onClick={() => setMobileOpen(true)}
              aria-label="Open navigation menu"
            >
              <Menu size={18} />
            </button>

            <button
              type="button"
              className="search-trigger"
              onClick={() => {
                setPaletteQuery("");
                setPaletteOpen(true);
              }}
              aria-label="Open command palette"
            >
              <Search size={14} aria-hidden="true" />
              <span className="search-trigger-label">Search servers, jump to page…</span>
              <kbd>Ctrl+K</kbd>
            </button>
          </div>

          <div className="topbar-right">
            <div
              className="conn-pill"
              role="status"
              aria-live="polite"
              title={`WebSocket status: ${CONN_LABEL[connectionState]}`}
            >
              <span className={`conn-dot ${connectionState}`} aria-hidden="true" />
              <span className="conn-label">{CONN_LABEL[connectionState]}</span>
            </div>

            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={() => navigate("/app/approvals?status=pending")}
              aria-label={`Pending approvals: ${pendingCount}`}
            >
              <Bell size={16} aria-hidden="true" />
              {pendingCount > 0 ? (
                <span className="icon-badge-count">{pendingCount > 99 ? "99+" : pendingCount}</span>
              ) : null}
            </button>

            <button
              type="button"
              className="btn btn-ghost btn-icon"
              onClick={toggleTheme}
              aria-label={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
              title={`Switch to ${theme === "dark" ? "light" : "dark"} theme`}
            >
              {theme === "dark" ? (
                <Sun size={16} aria-hidden="true" />
              ) : (
                <Moon size={16} aria-hidden="true" />
              )}
            </button>

            <div className="menu-anchor">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setUserMenuOpen((o) => !o)}
                aria-expanded={userMenuOpen}
                aria-haspopup="menu"
              >
                <span style={{ maxWidth: 140, overflow: "hidden", textOverflow: "ellipsis" }}>
                  {profile?.displayName || profile?.email || "User"}
                </span>
                {profile?.role ? (
                  <span className="badge badge-accent" style={{ textTransform: "uppercase" }}>
                    {profile.role}
                  </span>
                ) : null}
              </button>

              {userMenuOpen ? (
                <div className="menu-popover" role="menu">
                  <div style={{ padding: "6px 8px" }}>
                    <div style={{ fontWeight: 600, fontSize: 12 }}>
                      {profile?.displayName || "Authenticated User"}
                    </div>
                    <div className="text-xs text-muted" style={{ wordBreak: "break-all" }}>
                      {profile?.email}
                    </div>
                  </div>
                  <div className="menu-divider" />
                  <button
                    type="button"
                    className="menu-item"
                    role="menuitem"
                    onClick={() => {
                      setUserMenuOpen(false);
                      navigate("/app/settings");
                    }}
                  >
                    <Settings size={14} aria-hidden="true" />
                    Settings & API Keys
                  </button>
                  <button
                    type="button"
                    className="menu-item"
                    role="menuitem"
                    onClick={() => {
                      setUserMenuOpen(false);
                      toggleTheme();
                    }}
                  >
                    {theme === "dark" ? (
                      <Sun size={14} aria-hidden="true" />
                    ) : (
                      <Moon size={14} aria-hidden="true" />
                    )}
                    Toggle {theme === "dark" ? "Light" : "Dark"} Theme
                  </button>
                  <div className="menu-divider" />
                  <button
                    type="button"
                    className="menu-item"
                    role="menuitem"
                    style={{ color: "var(--risk-critical)" }}
                    onClick={() => {
                      setUserMenuOpen(false);
                      void signOut();
                    }}
                  >
                    <LogOut size={14} aria-hidden="true" />
                    Sign out
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>

        <main className="page-content">{children}</main>
      </div>

      {paletteOpen ? (
        <div
          className="palette-backdrop"
          role="dialog"
          aria-modal="true"
          aria-label="Command palette"
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) setPaletteOpen(false);
          }}
        >
          <div className="palette-panel">
            <div className="palette-input-row">
              <Search size={16} className="text-muted" aria-hidden="true" />
              <input
                type="text"
                autoFocus
                className="palette-input"
                placeholder="Jump to page or search MCP servers…"
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
              />
              <kbd className="text-xs text-muted">Esc</kbd>
            </div>
            <div className="palette-list">
              <div className="sidebar-group-label">Navigation</div>
              {filteredNav.map(({ to, label, Icon }) => (
                <button key={to} type="button" className="palette-item" onClick={() => jump(to)}>
                  <Icon size={15} className="text-muted" aria-hidden="true" />
                  <span>{label}</span>
                </button>
              ))}
              <button
                type="button"
                className="palette-item"
                onClick={() => {
                  toggleTheme();
                  setPaletteOpen(false);
                }}
              >
                {theme === "dark" ? (
                  <Sun size={15} className="text-muted" aria-hidden="true" />
                ) : (
                  <Moon size={15} className="text-muted" aria-hidden="true" />
                )}
                <span>Toggle {theme === "dark" ? "Light" : "Dark"} Theme</span>
              </button>

              {(paletteServers.data?.items?.length ?? 0) > 0 ? (
                <>
                  <div className="sidebar-group-label" style={{ marginTop: 8 }}>
                    Servers
                  </div>
                  {paletteServers.data?.items.map((srv) => (
                    <button
                      key={srv.id}
                      type="button"
                      className="palette-item"
                      onClick={() => jump(`/app/servers/${srv.id}`)}
                    >
                      <Server size={15} className="text-muted" aria-hidden="true" />
                      <span
                        style={{
                          flex: 1,
                          minWidth: 0,
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                      >
                        {srv.name}
                      </span>
                      <span className="text-xs mono text-muted">{srv.slug}</span>
                    </button>
                  ))}
                </>
              ) : null}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
