import { useEffect, useState } from 'react'
import { DockIconSchema, type DockIcon } from '@shared/ipc'
import { useWorkspace } from '../workspace/store'
import { useTheme, type ThemePreference } from '../theme'
import { useTextSize, type TextSize } from '../text-size'
import { Button } from '../ui'
import { SegmentedControl, SettingsRow, SettingsSection, ThemeSelect } from './controls'
import { themesForMode } from '../themes'

const THEME_OPTIONS: { value: ThemePreference; label: string }[] = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
]

// Scales the reading text in the conversation and documents. The session runs tighter than docs by
// design; this shifts both together. Default is the tuned baseline.
const TEXT_SIZE_OPTIONS: { value: TextSize; label: string; title: string }[] = [
  { value: 'compact', label: 'Compact', title: 'Denser, fits more on screen' },
  { value: 'medium', label: 'Default', title: 'The tuned baseline' },
  { value: 'comfortable', label: 'Comfortable', title: 'Larger, easier on the eyes' },
]

export function AppearanceSection() {
  const { preference, setPreference, lightTheme, darkTheme, setLightTheme, setDarkTheme } = useTheme()
  const { size, setSize } = useTextSize()
  const resetLayout = useWorkspace((s) => s.resetLayout)
  return (
    <>
      <SettingsSection
        title="Theme"
        note="Koda keeps a light pack and a dark pack, and switches between them with the mode."
      >
        <SettingsRow
          label="Appearance"
          description="Follow your Mac's system setting, or pin Koda to light or dark."
          control={
            <SegmentedControl
              ariaLabel="Theme"
              value={preference}
              options={THEME_OPTIONS}
              onChange={setPreference}
            />
          }
        />
        <SettingsRow
          label="Light theme"
          description="The appearance pack Koda uses whenever it is in light mode."
          control={
            <ThemeSelect
              ariaLabel="Light theme"
              value={lightTheme}
              options={themesForMode('light')}
              onChange={setLightTheme}
            />
          }
        />
        <SettingsRow
          label="Dark theme"
          description="The appearance pack Koda uses whenever it is in dark mode."
          control={
            <ThemeSelect
              ariaLabel="Dark theme"
              value={darkTheme}
              options={themesForMode('dark')}
              onChange={setDarkTheme}
            />
          }
        />
      </SettingsSection>

      {navigator.platform.startsWith('Mac') && <DockIconPicker />}

      <SettingsSection
        title="Text size"
        note="The conversation stays a touch denser than documents at every size."
      >
        <SettingsRow
          label="Reading text size"
          description="Scale the text in conversations and documents together."
          control={
            <SegmentedControl
              ariaLabel="Text size"
              value={size}
              options={TEXT_SIZE_OPTIONS}
              onChange={setSize}
            />
          }
        />
      </SettingsSection>

      <SettingsSection title="Layout">
        <SettingsRow
          label="Reset to default layout"
          description="Put the sidebar, the Sessions and Files split, and the conversation and preview panes back to their default sizes."
          control={<Button variant="secondary" onClick={resetLayout}>Reset</Button>}
        />
      </SettingsSection>
    </>
  )
}

function DockIconPicker() {
  const [selected, setSelected] = useState<DockIcon | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let initial = true
    const unsubscribe = window.koda.onSettingsChanged(({ dockIcon }) => {
      initial = false
      setSelected(dockIcon)
    })
    window.koda.getSettings()
      .then(({ dockIcon }) => { if (initial) setSelected(dockIcon) })
      .catch(() => { if (initial) setError('Couldn’t load your Dock icon.') })
    return () => {
      initial = false
      unsubscribe()
    }
  }, [])

  async function choose(dockIcon: DockIcon) {
    setError(null)
    const message = 'Couldn’t save the Dock icon. Try again.'
    try {
      // The settings broadcast updates the selection in every open window.
      const saved = await window.koda.updateSettings({ dockIcon })
      if (saved.dockIcon !== dockIcon) setError(message)
    } catch {
      setError(message)
    }
  }

  return (
    <SettingsSection title="App icon">
      <SettingsRow
        label="Dock icon"
        description="Choose what appears in the Dock while Koda is open."
        control={<span className="text-[12.5px] font-medium text-accent">{selected}</span>}
      >
        <div role="radiogroup" aria-label="Dock icon" className="grid grid-cols-[repeat(auto-fit,minmax(88px,1fr))] gap-y-4 pt-1">
          {DockIconSchema.options.map((icon) => (
            <label key={icon} className="flex cursor-pointer flex-col items-center gap-2">
              <input
                type="radio"
                name="dock-icon"
                value={icon}
                className="peer sr-only"
                checked={selected === icon}
                onChange={() => void choose(icon)}
              />
              <img
                alt=""
                draggable={false}
                src={'./dock-icons/' + icon + '.png'}
                className="size-12 rounded-[11px] shadow-soft ring-accent ring-offset-2 ring-offset-bg transition-shadow peer-checked:ring-2 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-[6px] peer-focus-visible:outline-accent"
              />
              <span className="text-[11.5px] text-text-muted peer-checked:font-semibold peer-checked:text-accent">{icon}</span>
            </label>
          ))}
        </div>
        {error && <p role="alert" className="mt-2 text-xs text-text-muted">{error}</p>}
      </SettingsRow>
    </SettingsSection>
  )
}
