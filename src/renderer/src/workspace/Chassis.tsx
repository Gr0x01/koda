import { useEffect } from 'react'
import { AnimatePresence, motion, duration, ease } from '../motion'
import { SurfaceHost } from '../surface/SurfaceHost'
import { ImageLightbox } from '../surface/ImageLightbox'
import { Settings } from '../settings/Settings'
import { Sidebar } from './Sidebar'
import { SourceControl } from './SourceControl'
import { LibraryHost } from './library/LibraryHost'
import { TitleBar } from './TitleBar'
import { StatusBar, BillingFallbackBanner, AccountSignInBanner, DataIntegrityBanner } from './StatusBar'
import { stageVisible, useWorkspace } from './store'
import { handleFileMenuCommand } from './file-menu-command'

// Settings / Versions swap in over the workspace: a soft fade + short rise, quicker fade-out. No scale
// (a full-cover panel zooming reads as a jump); the small y-lift gives it a "settles into place" feel.
const panelVariants = {
  hidden: { opacity: 0, y: 10, transition: { duration: duration.fast, ease: ease.out } },
  visible: { opacity: 1, y: 0, transition: { duration: duration.base, ease: ease.out } },
}

/**
 * The workspace chassis (ui-workspace.md §2) — Cursor's proven shell, inverted to be
 * conversation-first: a slim activity rail, the sessions sidebar (§7), the surface host (the
 * conversation, with artifact surfaces beside it later), and an ambient status bar. Replaces the
 * top-tab stopgap. Built on the store's flat session map + layout seam, so split/tile/multi-window
 * are additive later without reworking this shell.
 */
export function Chassis() {
  const settingsOpen = useWorkspace((s) => s.settingsOpen)
  const versionsOpen = useWorkspace((s) => s.versionsOpen)
  const setVersionsOpen = useWorkspace((s) => s.setVersionsOpen)
  // Stage expanded: the sidebar steps aside too, so the staged surface really is the whole window.
  const stageExpanded = useWorkspace((s) => s.stageExpanded && stageVisible(s))

  // The sidebar's Files tree is gone, so the native File menu remains the app-wide route to these.
  // New document is also visible inside the Library, where document creation belongs; either route
  // lands in the user's Documents/ home and opens on the Stage. A new folder still lands at the
  // project root. `filesRev` keeps the Library, document shelf, and @-mention picker live.
  //
  // A folder created this way keeps the name main gave it: rename-on-create needed the tree's inline
  // editor, and nothing else in the renderer can rename a folder. Flagged for RB rather than patched
  // over with invented UI.
  useEffect(() =>
    window.koda.onFileMenuCommand((command) => {
      const s = useWorkspace.getState()
      handleFileMenuCommand(command, {
        newDocument: () => void s.newDocument(),
        newFolder: () => void s.newFolder(),
        importFiles: () =>
          void window.koda
            .importFilesFromMenu()
            .then((result) => result && useWorkspace.setState((state) => ({ filesRev: state.filesRev + 1 })))
            .catch(console.error),
        filesImported: () => useWorkspace.setState((state) => ({ filesRev: state.filesRev + 1 })),
        // The visible doc editor answers (it owns the rendered DOM); no doc on the Stage = no-op.
        exportPdf: () => window.dispatchEvent(new CustomEvent('koda:export-pdf')),
      })
    }), [])

  // The activity rail is gone: Sessions is the sidebar (always present), everyday change review lives
  // in the Changes dock tab, and Settings / the full Versions (history) view are corner-summoned
  // overlays over the main area. Versions is the deep history surface (graph + branch review); the
  // everyday per-session save+review is the dock's Changes tab.
  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-bg text-text antialiased">
      <TitleBar />
      <DataIntegrityBanner />
      <BillingFallbackBanner />
      <AccountSignInBanner />
      {/* The workspace stays mounted underneath; Settings / Versions animate in as a full-cover layer
          over it (fade + soft rise) and fall away on close instead of hard-cutting. AnimatePresence lives
          here — the parent that owns the open flags — so the exit actually plays. */}
      <div className="relative flex min-h-0 flex-1">
        {!stageExpanded && <Sidebar />}
        {/* The main area sits flush against the window and is divided from the sidebar by a single
            hairline (the sidebar's right border) — flat and grounded, matching the sidebar's own
            square, edge-to-edge chrome rather than floating as a separate rounded card. */}
        <main className="min-h-0 flex-1 overflow-hidden">
          <SurfaceHost />
        </main>

        <AnimatePresence>
          {settingsOpen ? (
            <motion.div
              key="settings"
              variants={panelVariants}
              initial="hidden"
              animate="visible"
              exit="hidden"
              className="absolute inset-0 z-20 overflow-hidden bg-bg"
            >
              <Settings />
            </motion.div>
          ) : versionsOpen ? (
            // Full-area history — the deep graph/branch-review view, summoned from the status bar or the
            // Changes tab's "History →". Returns to the workspace via its back affordance.
            <motion.div
              key="versions"
              variants={panelVariants}
              initial="hidden"
              animate="visible"
              exit="hidden"
              className="absolute inset-0 z-20 overflow-hidden bg-bg"
            >
              <SourceControl onLeave={() => setVersionsOpen(false)} />
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>

      <StatusBar />

      {/* The Library — Koda's one search door. ⌘K, ⌘P and ⌘⇧F all summon it: documents by default, and
          every file in the project once you type. It owns its own open flag and AnimatePresence. */}
      <LibraryHost />

      {/* The one image preview — opened by any thumbnail anywhere (composer, transcript, Recent images). */}
      <ImageLightbox />
    </div>
  )
}
