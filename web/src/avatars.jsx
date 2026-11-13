// profile icons: the Arachnogit spider (public/mark.svg) in ten costumes. Head sits at (32,29), abdomen at (32,41) on a 64x64 disc.
const eyes = (c = '#fff') => <><ellipse cx="29.6" cy="27.9" rx="1.5" ry=".9" fill={c} /><ellipse cx="34.4" cy="27.9" rx="1.5" ry=".9" fill={c} /></>
const star = (x, y, r = 1) => <circle cx={x} cy={y} r={r} fill="#fde047" />
// [id, background, label, behind the spider, in front of it]
export const AVATARS = [
  ['clasica', '#1f1416', 'Clásica', null, null],
  ['bruja', '#4c1d95', 'Bruja', null, <><ellipse cx="32" cy="25" rx="9.5" ry="2.2" fill="#1f1233" /><path d="M26.4 25 L34 7 L37.6 25Z" fill="#2e1a4a" /><path d="M27 22.4h10.4" stroke="#f97316" strokeWidth="1.6" /><circle cx="46" cy="14" r="1.2" fill="#f97316" /><circle cx="17" cy="48" r="1.2" fill="#f97316" /></>],
  ['calabaza', '#292524', 'Calabaza', null, <><ellipse cx="32" cy="41" rx="9.6" ry="11" fill="#f97316" /><path d="M32 30v22M27 31.5q-2.5 9.5 0 19M37 31.5q2.5 9.5 0 19" stroke="#c2410c" strokeWidth=".9" fill="none" /><path d="M32 30q.5-3 3.5-3.5" stroke="#4d7c0f" strokeWidth="1.6" fill="none" strokeLinecap="round" /><path d="M27.6 38.2l2.2 3.4h-4.4zM36.4 38.2l2.2 3.4h-4.4z" fill="#3b1304" /><path d="M27.5 44.5l1.7 2.2 1.5-1.8 1.3 1.8 1.5-1.8 1.7 1.8 1.4-2.2 -1 3.6h-8.1z" fill="#3b1304" /></>],
  ['santa', '#14532d', 'Santa', null, <><path d="M26.4 25.2Q27.5 11 39.5 15.5L37.6 25.2Z" fill="#dc2626" /><rect x="25.2" y="23.4" width="13.6" height="3.6" rx="1.8" fill="#fff" /><circle cx="40" cy="15.6" r="2.7" fill="#fff" />{star(14, 16, .9)}{star(50, 40, .9)}{star(48, 12, .7)}</>],
  ['reno', '#1e3a5f', 'Reno', null, <><path d="M28.4 25.2 25.5 17.5M25.8 20.8 22 19.6M25.5 17.5 25.4 13.8M35.6 25.2 38.5 17.5M38.2 20.8 42 19.6M38.5 17.5 38.6 13.8" stroke="#a16207" strokeWidth="1.7" strokeLinecap="round" fill="none" /><circle cx="32" cy="32.8" r="1.7" fill="#ef4444" /><circle cx="32" cy="32.8" r="3" fill="#ef4444" opacity=".25" />{star(14, 14, .9)}{star(50, 50, .8)}</>],
  ['pirata', '#44403c', 'Pirata', null, <><path d="M21.5 26.2Q32 12.5 42.5 26.2Q32 22.6 21.5 26.2Z" fill="#111827" /><circle cx="32" cy="20.4" r="2.1" fill="#f5f5f4" /><path d="M30.8 21.6h2.4" stroke="#111827" strokeWidth=".8" /><path d="M26.6 24.8 37 32" stroke="#111827" strokeWidth=".9" /><ellipse cx="34.4" cy="27.9" rx="2.2" ry="1.7" fill="#111827" /></>],
  ['astronauta', '#0f172a', 'Astronauta', null, <><circle cx="32" cy="29" r="8.8" fill="#bae6fd" fillOpacity=".22" stroke="#e0f2fe" strokeWidth="1.7" /><path d="M26.2 24.6q2.4-3 6-3.2" stroke="#fff" strokeWidth="1.1" fill="none" strokeLinecap="round" opacity=".8" />{star(13, 15)}{star(51, 22, .8)}{star(48, 51)}{star(15, 50, .7)}</>],
  ['mago', '#312e81', 'Mago', null, <><ellipse cx="32" cy="25" rx="10" ry="2.2" fill="#1e1b8a" /><path d="M26.2 25 32 5.5 37.8 25Z" fill="#3b4cca" />{star(31, 16.5, 1.1)}{star(34, 21.5, .8)}{star(48, 40)}{star(14, 36, .8)}</>],
  ['ninja', '#3f3f46', 'Ninja', null, <><path d="M37.2 26.4l7-2.6M37.2 27.7l7 3" stroke="#dc2626" strokeWidth="1.7" strokeLinecap="round" /><rect x="26.5" y="25.6" width="11" height="2.7" rx="1" fill="#dc2626" /><rect x="29.8" y="25.6" width="4.4" height="2.7" fill="#cbd5e1" /></>],
  ['heroe', '#1e3a8a', 'Superhéroe', <path d="M17 21Q32 13 47 21L53 55Q32 49 11 55Z" fill="#dc2626" />, <><path d="M26.6 27.4Q32 24.2 37.4 27.4Q36 30.8 32 29.8Q28 30.8 26.6 27.4Z" fill="#111827" />{eyes()}</>],
]
export const avatarOf = id => AVATARS.find(a => a[0] === id) || AVATARS[0]
// `src` is the picture of the profile's email (Gravatar); without it the spider is shown
export function Avatar({ id, src, size = 28 }) {
  if (id === 'gravatar' && src) return <img className="av-face" aria-hidden="true" alt="" width={size} height={size} src={src} style={{ objectFit: 'cover' }} />
  const [, bg, , back, front] = avatarOf(id)
  return (
    <svg className="av-face" aria-hidden="true" width={size} height={size} viewBox="0 0 64 64">
      <circle cx="32" cy="32" r="32" fill={bg} />
      {back}
      <image href="/mark.svg" x="3" y="3" width="58" height="58" />
      {front}
    </svg>
  )
}
