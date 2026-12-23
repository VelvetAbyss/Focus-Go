import type { ProjectMatch } from '../domain/projectSearch'

export function ProjectMatchText({ hit }: { hit: ProjectMatch }) {
  return <>{hit.before}<mark>{hit.match}</mark>{hit.after}</>
}

export function ProjectMatchExcerpt({ hit, label }: { hit: ProjectMatch; label: string }) {
  return (
    <span className="pj-match">
      <span className="pj-match__field">{label}</span>
      <span className="pj-match__excerpt"><ProjectMatchText hit={hit} /></span>
    </span>
  )
}
