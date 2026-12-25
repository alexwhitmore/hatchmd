"""Which browser suites a change touches, so a small change doesn't run all of them.

Usage: python3 scripts/affected.py [base]
  base: what to compare with. Default: origin/main if it exists, else HEAD~1.
  Uncommitted changes count too.

Prints suite names separated by spaces (what scripts/check.sh affected runs).
Shared code (theme, shared controls, icons, the app's base styles, the store)
can change anything, so it selects every suite. The full check still runs
before a merge: this is for the loop while building.
"""
import json, subprocess, sys
from pathlib import Path

LOCAL = ['e2e', 'e2e-ai', 'e2e-site-kits', 'e2e-welcome', 'e2e-safety', 'a11y-check', 'e2e-tree', 'e2e-plugins', 'e2e-import', 'e2e-docs', 'e2e-images', 'e2e-video', 'e2e-theme-studio', 'e2e-bigvault', 'e2e-canvas', 'e2e-git-backup', 'e2e-history', 'e2e-instant', 'e2e-steady', 'perf-budget', 'e2e-bases', 'e2e-templates', 'e2e-blocks', 'e2e-block-layout', 'e2e-comments', 'e2e-export', 'e2e-routes', 'e2e-tooltips', 'e2e-slides', 'e2e-page-menu', 'e2e-page-outline', 'e2e-link-preview', 'e2e-resize', 'e2e-properties', 'e2e-peek', 'e2e-calendar', 'responsive-check', 'e2e-sidebar-cards', 'e2e-sessions', 'fit-check', 'e2e-privacy', 'e2e-select', 'e2e-site-page', 'e2e-keyboard', 'e2e-editor-package', 'e2e-editor-docs', 'device-check', 'e2e-features', 'e2e-site-look', 'e2e-ask-ai', 'e2e-scroll-fade', 'e2e-plugin-apps', 'e2e-data-sources', 'e2e-finance', 'e2e-hotkeys', 'e2e-team', 'e2e-shadcn', 'e2e-webmcp', 'e2e-wiki', 'e2e-send-to', 'e2e-focus-ring', 'e2e-chart-labels', 'e2e-dead-clicks', 'e2e-attention', 'e2e-touch-taps', 'e2e-ring-clip', 'e2e-line-below', 'e2e-search-filters', 'e2e-phone-app']
SERVER = ['e2e-sync', 'e2e-sharing', 'e2e-publish', 'e2e-domains', 'e2e-analytics', 'e2e-careers', 'e2e-roadmap', 'e2e-live', 'e2e-billing', 'e2e-security', 'e2e-workspaces', 'e2e-team-sync', 'e2e-wiki-team']
# Builds the desktop app and opens it: run on its own after the browser suites, so its timings aren't crowded
DESKTOP = ['desktop-budget']
EVERYTHING = LOCAL + SERVER + DESKTOP

# What each workspace package's own code affects (suite names). A change in a
# package also selects the suites of every package that depends on it, directly
# or not: that comes from the dependency graph below, not from this table.
OWN = {
    '@hatch/theme': EVERYTHING,
    '@hatch/ui-dom': EVERYTHING,
    '@hatch/icons': EVERYTHING,
    '@hatch/vault': LOCAL + ['e2e-sync'],
    '@hatch/platform': LOCAL + ['e2e-sync'],
    '@hatch/editor': ['e2e', 'e2e-blocks', 'e2e-block-layout', 'e2e-focus-ring', 'e2e-images', 'e2e-video', 'e2e-comments', 'e2e-templates', 'a11y-check', 'e2e-live', 'responsive-check', 'fit-check', 'e2e-dead-clicks'],
    '@hatch/blocks': ['e2e-blocks', 'e2e-block-layout', 'e2e-focus-ring', 'e2e-chart-labels', 'e2e-docs', 'e2e-video', 'e2e-publish', 'e2e-export', 'responsive-check'],
    '@hatch/highlight': ['e2e-blocks', 'e2e-publish'],
    '@hatch/markdown': ['e2e', 'e2e-blocks', 'e2e-import', 'e2e-publish', 'e2e-export'],
    '@hatch/bases': ['e2e-bases', 'e2e-blocks', 'e2e-publish'],
    '@hatch/canvas': ['e2e-canvas'],
    '@hatch/plugins': ['e2e-plugins', 'e2e-blocks', 'e2e-templates', 'a11y-check', 'responsive-check', 'fit-check', 'e2e-dead-clicks'],
    '@hatch/plugin-api': ['e2e-plugins', 'e2e-safety', 'e2e-plugin-apps', 'e2e-data-sources', 'e2e-finance'],
    '@hatch/import': ['e2e-import', 'e2e-docs', 'e2e'],
    '@hatch/git-backup': ['e2e-git-backup', 'e2e-history'],
    '@hatch/sync': ['e2e-sync', 'e2e-sharing', 'e2e-live', 'e2e-history', 'e2e-team-sync', 'e2e-wiki-team'],
    '@hatch/live': ['e2e-live', 'e2e-plugin-apps', 'e2e-wiki-team'],
    '@hatch/account': SERVER,
    # Tools for the browser's AI: the app's (e2e-webmcp) and the shadcn components' (e2e-shadcn)
    '@hatch/webmcp': ['e2e-webmcp', 'e2e-shadcn'],
    # Search: the palette, the chat's search tool, links typed with [[ and site search
    '@hatch/search': ['e2e', 'e2e-search-filters', 'e2e-blocks', 'e2e-ai', 'e2e-publish', 'e2e-bigvault'],
    # Heading ids and which heading you're reading: the outline, the marks at a note's edge, docs sites' On this page
    '@hatch/toc': ['e2e-page-outline', 'e2e-plugins', 'e2e-docs', 'e2e-routes'],
    # Rendering, sanitizing and diffs: the app draws embeds, exports and history with it, sites and email are built from it
    '@hatch/text': ['e2e-blocks', 'e2e-publish', 'e2e-export', 'e2e-slides', 'e2e-history', 'e2e-git-backup', 'e2e-ai'],
    '@hatch/publish': ['e2e-slides', 'e2e-publish', 'e2e-block-layout', 'e2e-focus-ring', 'e2e-site-page', 'e2e-docs', 'e2e-domains', 'e2e-careers', 'e2e-roadmap', 'e2e-export', 'responsive-check'],
    # Location stripping and image sizes: what published sites serve
    '@hatch/media': ['e2e-publish'],
    # Typed queries over notes: the MCP query tool for now
    '@hatch/content': [],
    '@hatch/mcp': DESKTOP,
    # The chat core. The platform seam only takes its types, so the rule below keeps this narrow
    '@hatch/ai': ['e2e-ai'],
    '@hatch/starter': ['e2e', 'e2e-instant', 'e2e-steady'],
    '@hatch/yaml': [],
    # Routines: no browser suite, their unit tests cover them
    '@hatch/routines': [],
    '@hatch/runner': [],
    # Public-only fetch: the server's webhooks use it
    '@hatch/net': SERVER,
    # The shared UI: every package it depends on feeds it, so they all select LOCAL
    '@hatch/app': LOCAL,
    '@hatch/server': SERVER,
    # Thin shells around the app. Their own folders have rules below.
    '@hatch/web': [],
    # Its own folder selects desktop-budget (rules below); packages it bundles into the main process are listed there too
    '@hatch/desktop': [],
    # The phone app's own layout (42-phone.css) is checked on its own build
    '@hatch/mobile': ['e2e-phone-app'],
}

# First match wins. A path prefix, then the suites it affects.
# Folders of workspace packages not listed here come from the graph (see suites_for).
RULES = [
    # Shared by everything on screen
    ('packages/app/src/styles/00-', EVERYTHING),
    ('packages/app/src/styles/01-', EVERYTHING),
    ('packages/app/src/components/ui.tsx', EVERYTHING),
    ('packages/app/src/store.ts', EVERYTHING),
    # The store's slices (see store.ts): each one's own suites
    ('packages/app/src/store/state.ts', EVERYTHING),
    ('packages/app/src/store/files.ts', ['e2e-tree', 'e2e-ai', 'e2e-history', 'e2e-comments', 'e2e-routes', 'e2e-safety']),
    ('packages/app/src/store/creating.ts', ['e2e', 'e2e-tree', 'e2e-templates', 'e2e-bases', 'e2e-canvas', 'e2e-welcome']),
    ('packages/app/src/store/syncing.ts', ['e2e-sync', 'e2e-sharing', 'e2e-live']),
    ('packages/app/src/store/accounts.ts', ['e2e-sync', 'e2e-billing']),
    ('packages/app/src/store/noteProps.ts', ['e2e-properties', 'e2e-bases', 'e2e-ai']),
    ('packages/app/src/App.tsx', EVERYTHING),
    # store.ts calls router.sync on every open, so any route change hits every suite
    ('packages/app/src/route', EVERYTHING),
    ('packages/url-state/', ['e2e-routes']),
    ('pnpm-lock.yaml', EVERYTHING),
    ('package.json', EVERYTHING),
    ('apps/web/', EVERYTHING),
    ('apps/desktop/', DESKTOP),
    ('apps/mobile/', []),
    ('apps/server/', SERVER),
    # The chat: its core package, its screens and its styles
    # Bundled into the desktop app's main process and MCP server: desktop-budget times and sizes them
    ('packages/ai/src/acp/', ['e2e-ai'] + DESKTOP),
    ('packages/sessions/', DESKTOP),
    ('packages/errors/src/node', DESKTOP),
    ('packages/vault/src/node', LOCAL + ['e2e-sync'] + DESKTOP),
    ('packages/ai/', ['e2e-ai']),
    ('packages/app/src/ai/askAi', ['e2e-ask-ai']),
    ('packages/app/src/ai/sendTo', ['e2e-send-to']),
    ('packages/app/src/components/SendToMenu', ['e2e-send-to']),
    ('packages/ai/src/sendTo', ['e2e-send-to']),
    ('packages/app/src/ai/', ['e2e-ai', 'a11y-check', 'responsive-check']),
    ('packages/app/src/styles/35-ai', ['e2e-ai', 'responsive-check', 'device-check']),
    # App files that are narrower than the app as a whole
    ('packages/app/src/components/CanvasView', ['e2e-canvas']),
    ('packages/app/src/components/canvas/', ['e2e-canvas']),
    ('packages/app/src/components/BasesView', ['e2e-bases', 'e2e-calendar', 'e2e-peek']),
    ('packages/app/src/components/bases/', ['e2e-bases', 'e2e-calendar', 'e2e-peek', 'e2e-chart-labels']),
    ('packages/app/src/styles/27-bases.css', ['e2e-bases', 'e2e-chart-labels']),
    ('packages/app/src/components/BoardView', ['e2e-bases', 'e2e-careers']),
    ('packages/app/src/components/ThemeStudio', ['e2e-theme-studio']),
    ('packages/app/src/styles/views/theme-studio', ['e2e-theme-studio', 'e2e-publish', 'e2e-site-look']),
    ('packages/app/src/styles/views/publish', ['e2e-publish', 'e2e-site-look', 'e2e-site-page', 'e2e-analytics', 'e2e-sessions']),
    ('packages/app/src/styles/views/kit', ['responsive-check']),
    ('packages/app/src/components/Sidebar.', ['e2e-tree', 'a11y-check', 'e2e', 'responsive-check']),
    ('packages/app/src/components/SiteDomain', ['e2e-domains']),
    ('packages/app/src/components/SiteStats', ['e2e-analytics']),
    ('packages/app/src/components/SiteNotify', ['e2e-publish']),
    ('packages/app/src/components/SitePreview', ['e2e-publish']),
    ('packages/app/src/components/PublishStart', ['e2e-publish', 'e2e-site-kits']),
    ('packages/app/src/siteKits', ['e2e-site-kits', 'e2e-welcome']),
    ('packages/app/src/components/Welcome', ['e2e-welcome', 'e2e-sidebar-cards', 'a11y-check', 'responsive-check']),
    # Sidebar cards: guides and announcements
    ('packages/app/src/cards', ['e2e-sidebar-cards']),
    ('packages/app/src/guides', ['e2e-sidebar-cards']),
    ('packages/app/src/components/SidebarCard', ['e2e-sidebar-cards', 'a11y-check', 'responsive-check']),
    ('packages/app/src/components/DocsSettings', ['e2e-docs']),
    ('packages/app/src/components/Publish', ['e2e-site-kits', 'e2e-publish', 'e2e-domains', 'e2e-analytics', 'e2e-careers', 'e2e-roadmap']),
    ('packages/app/src/components/Sites', ['e2e-routes', 'e2e-publish']),
    ('packages/app/src/components/Import', ['e2e-import', 'e2e-docs']),
    ('packages/app/src/components/CsvGrid', ['e2e-import', 'e2e-images']),
    ('packages/app/src/sheets/', ['e2e-import']),
    ('packages/app/src/styles/38-csv', ['e2e-import']),
    ('packages/app/src/components/Kit', ['responsive-check']),
    ('packages/app/src/components/Settings', LOCAL + ['e2e-sync', 'e2e-sharing', 'e2e-billing']),
    ('packages/app/src/components/settings/', LOCAL + ['e2e-sync', 'e2e-sharing', 'e2e-billing']),
    ('packages/app/src/components/VaultPeople', ['e2e-sharing', 'responsive-check']),
    ('packages/app/src/comment', ['e2e-comments']),
    ('packages/app/src/history', ['e2e-history', 'e2e-git-backup', 'e2e-live']),
    ('packages/app/src/gitBackup', ['e2e-git-backup', 'e2e-history']),
    ('packages/app/src/export/', ['e2e-export', 'e2e-slides']),
    ('packages/app/src/components/Present', ['e2e-slides']),
    ('packages/app/src/present', ['e2e-slides']),
    ('packages/app/src/styles/35-present', ['e2e-slides']),
    ('packages/app/src/styles/views/present', ['e2e-slides']),
    ('packages/app/src/slides', ['e2e-slides']),
    ('packages/app/src/fileMoves', ['e2e-tree', 'e2e-history', 'e2e-comments']),
    ('packages/app/src/tree', ['e2e-tree']),
    ('packages/app/src/favorites', ['e2e-tree']),
    ('packages/app/src/tag', ['e2e-tree', 'e2e-plugins']),
    ('packages/app/src/templates', ['e2e-templates']),
    ('packages/app/src/cloud', ['e2e-sync', 'e2e-sharing']),
    ('packages/app/src/careers', ['e2e-careers']),
    ('packages/app/src/candidate', ['e2e-careers']),
    ('packages/app/src/components/EmailCandidate', ['e2e-careers']),
    ('packages/app/src/noteSync', ['e2e', 'e2e-sync', 'e2e-history']),
    # Loading screens early (hover, focus, predicted pointer) and drawing them without a loading frame
    ('packages/app/src/intent', ['e2e-instant', 'e2e-canvas', 'e2e-bases']),
    ('packages/app/src/screens', ['e2e-instant', 'e2e-canvas', 'e2e-bases', 'e2e-sessions', 'e2e-careers', 'e2e-blocks', 'perf-budget']),
    ('packages/app/src/preloadable', ['e2e-instant', 'e2e-canvas', 'e2e-bases']),
    ('packages/app/src/styles/', LOCAL),
    ('packages/app/', LOCAL),
    ("packages/sessions/", ['e2e-sessions']),
    ("packages/app/src/components/Sessions", ['e2e-sessions']),
    ("packages/app/src/sessionsText.ts", ['e2e-sessions']),
    ("packages/app/src/views.ts", ['e2e-sessions', 'e2e-plugin-apps']),
    ('examples/plugins/', ['e2e-plugin-apps']),
    ('examples/fleet/', ['e2e-data-sources']),
    ('examples/finance/', ['e2e-finance']),
    ('packages/app/src/components/PrivacySettings', ['e2e-privacy', 'e2e-webmcp']),
    ('packages/errors/', ['e2e-privacy']),
    ('packages/platform/src/index.ts', ['e2e-privacy']),
    ("packages/app/src/components/settings/Security", ['e2e-security']),
    ("packages/app/src/components/SignIn.tsx", ['e2e-security', 'e2e-sync', 'e2e-workspaces']),
    ("packages/account/", ['e2e-security', 'e2e-sync', 'e2e-workspaces']),
    ("packages/app/src/components/settings/SingleSignOn", ['e2e-workspaces']),
    ("apps/server/src/sso.ts", ['e2e-workspaces']),
    ("apps/server/src/scim.ts", ['e2e-workspaces']),
    ("packages/app/src/components/settings/Provisioning", ['e2e-workspaces']),
    ("packages/app/src/components/settings/OwnerStep", ['e2e-workspaces']),
    ("apps/server/src/activityStream.ts", ['e2e-workspaces']),
    ("packages/app/src/components/settings/WorkspaceActivity", ['e2e-workspaces']),
    ("apps/server/src/authState.ts", ['e2e-security']),
    ("packages/app/src/components/settings/Workspace", ['e2e-workspaces']),
    ("packages/app/src/components/Select.tsx", ['e2e-select']),
    ("packages/app/src/sitePagePanel.tsx", ['e2e-site-page', 'a11y-check', 'fit-check', 'responsive-check']),
    ("packages/app/src/components/SitePage.tsx", ['e2e-site-page', 'a11y-check', 'fit-check', 'responsive-check']),
    ("packages/publish/src/preview.ts", ['e2e-site-page']),
    ("packages/plugin-api/src/frame/site-preview.html", ['e2e-site-page', 'a11y-check', 'fit-check', 'responsive-check']),
    ("packages/ui-dom/src/viewport.ts", ['e2e-keyboard', 'device-check', 'responsive-check']),
    ("packages/editor/src/popup.ts", ['e2e-keyboard', 'e2e-blocks', 'e2e-touch-taps']),
    ("packages/editor/src/lineBelow.ts", ['e2e-line-below', 'e2e-blocks']),
    ("packages/app/src/components/NoteView.tsx", ['e2e-line-below']),
    ("packages/editor/src/bounds.ts", ['e2e-keyboard', 'e2e-blocks']),
    ("packages/app/src/styles/06-status-bar.css", ['e2e-keyboard', 'responsive-check']),
    ("scripts/build-editor-package.ts", ['e2e-editor-package']),
    # Ask AI in the selection toolbar
    ("packages/editor/src/askAi.ts", ['e2e-ask-ai', 'e2e-editor-package']),
    ("packages/editor/src/bubble.ts", ['e2e', 'e2e-ask-ai', 'e2e-send-to', 'e2e-editor-package']),
    # The editor as an installed package: its code, and the app styles its ui.css is built from
    ("packages/editor/", ['e2e-editor-package', 'e2e-editor-docs']),
    ("packages/app/src/styles/01-buttons.css", ['e2e-editor-package', 'e2e-editor-docs']),
    # The editor docs' live demos
    ("apps/editor-docs/", ['e2e-editor-docs']),
    ("packages/app/src/styles/08-menus.css", ['e2e-editor-package']),
    ("packages/app/src/styles/28-live.css", ['e2e-editor-package']),
    ("packages/plugins/src/plugins.css", ['e2e-editor-package']),
    ("packages/app/src/features.ts", ['e2e-features']),
    ("packages/app/src/store/features.ts", ['e2e-features']),
    ("packages/app/src/components/settings/Features.tsx", ['e2e-features']),
    ("packages/app/src/components/FeatureOff.tsx", ['e2e-features', 'e2e-canvas']),
    ("packages/app/src/components/SiteLook.tsx", ['e2e-site-look']),
    ("packages/publish/src/siteStyle.ts", ['e2e-site-look']),
    ("packages/publish/src/announce.ts", ['e2e-site-look']),
    ("packages/app/src/styles/39-scroll-fade.css", ['e2e-scroll-fade']),
    ("packages/app/src/components/settings/Hotkeys.tsx", ['e2e-hotkeys', 'fit-check']),
    ("packages/app/src/hotkeys.ts", ['e2e-hotkeys', 'e2e-tooltips']),
    ("packages/app/src/components/settings/hotkeyRules.ts", ['e2e-hotkeys']),
    ("packages/ui-dom/src/hotkeys.ts", ['e2e-hotkeys', 'e2e-tooltips', 'e2e']),
    ("apps/team/", ['e2e-team', 'e2e-team-sync']),
    ('apps/wiki/', ['e2e-wiki', 'e2e-wiki-team']),
    ('packages/wiki-model/', ['e2e-wiki']),
    ('packages/comments/', ['e2e-comments', 'e2e-wiki', 'e2e-tree', 'e2e-history']),
    ('packages/app/src/components/CommentThreads.tsx', ['e2e-comments', 'e2e-wiki']),
    ('packages/platform/src/workspace.ts', ['e2e-team', 'e2e-wiki']),
    ('packages/app/src/shell.css', ['e2e-team', 'e2e-wiki']),
    ("packages/app/src/ai/webmcp", ['e2e-webmcp']),
    ("packages/react/", ['e2e-team', 'e2e-shadcn', 'e2e-wiki']),
    ("packages/team-model/", ['e2e-team', 'e2e-shadcn', 'e2e-wiki']),
    ("apps/registry/", ['e2e-shadcn']),
    ("apps/shadcn-demo/", ['e2e-shadcn']),
    ("packages/app/src/grid", ['e2e-shadcn']),
    ("packages/app/src/components/CsvGrid", ['e2e-shadcn']),
    ("packages/theme/src/tokens.css", ['e2e-shadcn', 'e2e-editor-package']),
    ("packages/app/src/attention", ['e2e-attention']),
    ("packages/vault/src/agentLog.ts", ['e2e-attention']),
]

# Checked after the package graph
DOC_RULES = [
    # A suite's own script (scripts/e2e-<name>.py is handled in suites_for)
    ('scripts/a11y-check.py', ['a11y-check']),
    ('scripts/responsive-check.py', ['responsive-check', 'device-check']),
    ('scripts/device-check.py', ['device-check']),
    ('scripts/fit-check.py', ['fit-check']),
    ('scripts/e2e-dead-clicks.py', ['e2e-dead-clicks']),
    ('scripts/fit_detect.py', ['fit-check', 'responsive-check', 'device-check']),
    ('scripts/desktop-budget', DESKTOP),
    # Nothing on screen
    ('docs/', []),
    ('scripts/', []),
    ('README', []),
    ('AGENTS.md', []),
    ('CLAUDE.md', []),
    # Agent skills and hooks
    ('.claude/', []),
    ('.github/', []),
    # Docker and Caddy files: no browser suite runs them. scripts/backup-check.sh covers backups
    ('deploy/', []),
]


ROOT = Path(__file__).resolve().parent.parent


def workspace() -> tuple[dict[str, str], dict[str, set[str]]]:
    """Package name -> folder, and package name -> the @hatch/* packages it depends on."""
    dirs: dict[str, str] = {}
    deps: dict[str, set[str]] = {}
    for pj in sorted(list(ROOT.glob('packages/*/package.json')) + list(ROOT.glob('apps/*/package.json'))):
        data = json.loads(pj.read_text())
        name = data['name']
        dirs[name] = pj.parent.relative_to(ROOT).as_posix() + '/'
        found = {**data.get('dependencies', {}), **data.get('devDependencies', {})}
        deps[name] = {d for d in found if d.startswith('@hatch/')}
    return dirs, deps


DIRS, DEPS = workspace()


def dependents_of(name: str) -> set[str]:
    """Every package that depends on `name`, directly or through others."""
    out: set[str] = set()
    todo = [name]
    while todo:
        cur = todo.pop()
        for pkg, ds in DEPS.items():
            if cur in ds and pkg not in out:
                out.add(pkg)
                todo.append(pkg)
    return out


def package_suites(name: str) -> list[str]:
    picked: set[str] = set(OWN.get(name, EVERYTHING))  # unknown package: run everything
    for dep in dependents_of(name):
        picked.update(OWN.get(dep, EVERYTHING))
    return [s for s in EVERYTHING if s in picked]


class GitError(Exception):
    pass


def git(*args: str) -> str:
    r = subprocess.run(['git', *args], capture_output=True, text=True)
    if r.returncode != 0:
        raise GitError(f"git {' '.join(args)} failed: {r.stderr.strip()}")
    return r.stdout


def changed(base: str) -> set[str]:
    files = set(git('diff', '--name-only', f'{base}...HEAD').split())
    files |= set(git('diff', '--name-only', 'HEAD').split())
    files |= set(git('ls-files', '--others', '--exclude-standard').split())
    return files


def suites_for(path: str) -> list[str]:
    # A package's own guide for agents changes nothing on screen
    if path.endswith('/AGENTS.md'):
        return []
    for prefix, suites in RULES:
        if path.startswith(prefix):
            return suites
    if path.startswith('scripts/e2e'):  # scripts/e2e-<name>.py runs itself
        name = path.rsplit('/', 1)[-1].removesuffix('.py')
        return [name] if name in EVERYTHING else []
    for name, folder in DIRS.items():
        if path.startswith(folder):
            return package_suites(name)
    for prefix, suites in DOC_RULES:
        if path.startswith(prefix):
            return suites
    return EVERYTHING  # Something new: run everything rather than miss it


def self_test() -> None:
    cases = [
        ('packages/canvas/src/x.ts', ['e2e-tree']),
        ('packages/bases/src/x.ts', ['e2e-tree']),
        ('packages/publish/src/x.ts', ['e2e-canvas']),
        ('packages/plugin-api/src/x.ts', ['e2e-blocks', 'e2e-templates']),
        ('packages/markdown/src/x.ts', ['e2e-routes']),
        ('packages/text/src/x.ts', ['e2e-history', 'e2e-publish']),
        ('packages/vault/src/x.ts', ['e2e-publish']),
        ('packages/sync/src/x.ts', ['e2e-live', 'e2e-sync']),
        ('packages/app/src/route.ts', EVERYTHING),
        ('packages/app/src/routeHelpers.ts', EVERYTHING),
        ('packages/app/src/components/CanvasView.tsx', ['e2e-canvas']),
        ('docs/x.md', []),
        ('packages/vault/AGENTS.md', []),
        ('.claude/skills/x/SKILL.md', []),
        ('scripts/e2e-tree.py', ['e2e-tree']),
        ('apps/editor-docs/src/pages/demo.css', ['e2e-editor-docs']),
        ('packages/app/src/careers.ts', ['e2e-careers']),
        ('packages/app/src/careersMail.ts', ['e2e-careers']),
        ('scripts/e2e-ai.py', ['e2e-ai']),
        ('packages/ai/src/runner.ts', ['e2e-ai']),
        ('packages/app/src/ai/chat.ts', ['e2e-ai']),
        ('apps/desktop/main/main.ts', ['desktop-budget']),
        ('scripts/desktop-budget.py', ['desktop-budget']),
        ('packages/ai/src/acp/node.ts', ['e2e-ai', 'desktop-budget']),
        ('packages/sessions/src/x.ts', ['desktop-budget']),
    ]
    bad = 0
    for path, want in cases:
        got = suites_for(path)
        missing = [w for w in want if w not in got]
        if missing or (not want and got):
            print(f'FAIL {path}: missing {missing}, got {got}')
            bad += 1
    if suites_for('packages/app/src/components/CanvasView.tsx') != ['e2e-canvas']:
        print('FAIL app file rule should stay narrow')
        bad += 1
    if bad:
        sys.exit(1)
    print(f'affected.py self-test passed ({len(cases)} cases)')


def main() -> None:
    if '--self-test' in sys.argv:
        self_test()
        return
    # check.sh reads the suite lists from here, so they're written down once
    if len(sys.argv) == 3 and sys.argv[1] == '--suites':
        print(' '.join({'local': LOCAL, 'server': SERVER, 'desktop': DESKTOP}[sys.argv[2]]))
        return
    try:
        if len(sys.argv) > 1:
            base = sys.argv[1]
        else:
            r = subprocess.run(['git', 'rev-parse', '--verify', '-q', 'origin/main'], capture_output=True, text=True)
            base = 'origin/main' if r.returncode == 0 else 'HEAD~1'
        files = changed(base)
    except GitError as e:
        print(f'affected.py: {e}', file=sys.stderr)
        sys.exit(2)
    picked: set[str] = set()
    for f in files:
        picked.update(suites_for(f))
    print(' '.join(s for s in EVERYTHING if s in picked))


if __name__ == '__main__':
    main()
