import './ManagerCard.css'

// "Who I report to", as four facts: initials, name, email, phone.
//
// It lives here rather than in a page because two pages show it — My team and My profile —
// and the same four facts laid out two different ways is how two pages start quietly
// disagreeing about what a manager card is.
function ManagerCard({ manager }) {
  const initials = manager.name
    .trim()
    .split(/\s+/)
    .map((word) => word[0] ?? '')
    .join('')
    .slice(0, 2)
    .toUpperCase()

  return (
    <div className="manager-card">
      {/* Decorative: the name is right there next to it */}
      <span className="manager-avatar" aria-hidden="true">
        {initials}
      </span>
      <div className="manager-text">
        <span className="manager-name">{manager.name}</span>
        {/* A mailto link, because "ask your manager" is the whole point of showing this */}
        <a className="manager-email" href={`mailto:${manager.email}`}>
          {manager.email}
        </a>
        {manager.phone && <span className="manager-phone">{manager.phone}</span>}
      </div>
    </div>
  )
}

export default ManagerCard
