import { setTheme, useTheme, type ThemeChoice } from '../lib/theme.ts'
import { Segmented } from './form.tsx'

const options = [
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
  { value: 'system', label: 'System' },
] as const satisfies { value: ThemeChoice; label: string }[]

export function ThemeSwitch() {
  return <Segmented label="Colour theme" options={options} value={useTheme()} onChange={setTheme} />
}
