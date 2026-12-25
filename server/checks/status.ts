export function parseStatusRanges(text: string): [number, number][] {
  const ranges = text.split(',').map((part): [number, number] => {
    const match = /^\s*(\d{3})\s*(?:-\s*(\d{3})\s*)?$/.exec(part)
    if (!match) throw new Error('Use codes or ranges such as 200-299,304')
    const low = Number(match[1])
    const high = Number(match[2] ?? match[1])
    if (low < 100 || high > 599 || low > high) throw new Error('Status codes run from 100 to 599, lowest first')
    return [low, high]
  })
  return ranges
}

export function matchesStatus(text: string, code: number): boolean {
  return parseStatusRanges(text).some(([low, high]) => code >= low && code <= high)
}
