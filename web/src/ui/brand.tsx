const panes = [
  { path: 'M15 27.5A17 17 0 0 1 30 13.1V27.5z', isLetter: true },
  { path: 'M15 31.5h15v11H15z', isLetter: true },
  { path: 'M15 46.5h15v11H15z', isLetter: true },
  { path: 'M34 46.5h15v11H34z', isLetter: true },
  { path: 'M34 31.5h15v11H34z', isLetter: false },
  { path: 'M34 13.1A17 17 0 0 1 49 27.5H34z', isLetter: false },
]

export const letterPanes = 4

export function WindowMark({ lit = letterPanes, className }: { lit?: number; className?: string }) {
  return (
    <svg viewBox="0 0 64 64" aria-hidden="true" className={className}>
      <path d="M8 62V30a24 24 0 0 1 48 0v32z" fill="#231a45" stroke="#5b4a94" strokeWidth="3" />
      {panes.map(({ path, isLetter }, index) => (
        <path
          key={path}
          d={path}
          className={`transition-[fill] duration-500 ${isLetter && index < lit ? 'fill-[#ffc452]' : 'fill-[#43357a]'}`}
        />
      ))}
    </svg>
  )
}
