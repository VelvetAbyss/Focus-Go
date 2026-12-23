import { CheckCircle2, Circle, Mail, Pencil, Phone } from 'lucide-react'
import type { CSSProperties } from 'react'
import { DialogTitle } from '@/components/ui/dialog'
import { ROLE } from '../../../shared/design/tokens'
import Avatar from '../../../shared/ui/Avatar'
import type { ProjectPerson, TaskItem } from '../../../data/models/types'
import { useProjectsI18n } from '../projectsI18n'

type PersonProfileProps = {
  person: ProjectPerson
  linkedTasks: TaskItem[]
  onRequestEdit: () => void
  onOpenTask: (task: TaskItem) => void
}

const PersonProfile = ({ person, linkedTasks, onRequestEdit, onOpenTask }: PersonProfileProps) => {
  const i18n = useProjectsI18n()
  const hasContact = person.email || person.phone || person.note

  return (
    <div className="pd-person-profile" style={{ '--member-color': ROLE[person.roleType] } as CSSProperties}>
      <div className="pd-person-profile__banner" />
      <div className="pd-person-profile__head">
        <Avatar
          alt=""
          name={person.name}
          blobHash={person.avatarBlobHash}
          seed={person.avatarSeed ?? person.id}
          size={96}
          className="pd-person-profile__avatar"
        />
        <button
          type="button"
          autoFocus
          className="pd-person-profile__edit"
          onClick={onRequestEdit}
        >
          <Pencil size={13} />
          {i18n.detail.edit}
        </button>
      </div>

      <div className="pd-person-profile__body">
        <p className="project-dialog__eyebrow">{i18n.dialog.personDetailEyebrow}</p>
        <DialogTitle className="pd-person-profile__name">{person.name}</DialogTitle>
        <span className="pd-person-profile__role">{i18n.roles[person.roleType]}</span>

        {hasContact && <div className="pd-person-profile__contact">
          {person.email ? (
            <a className="pd-person-profile__contact-row" href={`mailto:${person.email}`}>
              <Mail size={14} />
              <span>{person.email}</span>
            </a>
          ) : null}
          {person.phone ? (
            <a className="pd-person-profile__contact-row" href={`tel:${person.phone}`}>
              <Phone size={14} />
              <span>{person.phone}</span>
            </a>
          ) : null}
          {person.note ? (
            <p className="pd-person-profile__note">{person.note}</p>
          ) : null}
        </div>}

        <div className="pd-person-profile__tasks">
          <p className="project-dialog__eyebrow">{i18n.dialog.linkedTasks} <span className="pd-count">{linkedTasks.length}</span></p>
          {linkedTasks.length === 0 ? (
            <p className="pd-empty-inline">—</p>
          ) : (
            <ul className="pd-person-profile__task-list">
              {linkedTasks.map((task) => (
                <li key={task.id}>
                  <button
                    type="button"
                    className="pd-person-profile__task"
                    onClick={() => onOpenTask(task)}
                  >
                    {task.status === 'done' ? (
                      <CheckCircle2 size={14} className="text-tone-done" />
                    ) : (
                      <Circle size={14} className="text-[color:color-mix(in srgb, var(--text-primary) 35%, transparent)]" />
                    )}
                    <span className="pd-person-profile__task-title" title={task.title}>{task.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </div>
  )
}

export default PersonProfile
