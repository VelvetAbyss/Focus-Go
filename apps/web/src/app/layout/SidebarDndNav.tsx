import type { Ref } from 'react'
import { NavLink } from 'react-router-dom'
import { useNavigationSound } from '../../shared/sound/useNavigationSound'
import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import { SortableContext, sortableKeyboardCoordinates, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { DiscoveryNewBadge } from '../../shared/ui/DiscoveryNewBadge'
import { markDiscoveryNewTargetSeen } from '../../shared/discovery/discoveryNewTargetActions'
import { SIDEBAR_DISCOVERY_TARGET_BY_ITEM_ID } from '../../shared/discovery/newTargets'
import type { SidebarNavItem } from './Sidebar'
import ActiveIndicator from '../../shared/motion/ActiveIndicator'

type SidebarDndNavProps = {
  navRef: Ref<HTMLElement>
  items: SidebarNavItem[]
  collapsed: boolean
  ariaLabel: string
  onOrderChange: (activeId: string, overId: string) => void
}

type SortableSidebarItemProps = {
  item: SidebarNavItem
  collapsed: boolean
}

const SortableSidebarItem = ({ item, collapsed }: SortableSidebarItemProps) => {
  const navigationSound = useNavigationSound(item.to)
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id: item.id })
  const discoveryTarget = SIDEBAR_DISCOVERY_TARGET_BY_ITEM_ID[item.id]
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
  }

  return (
    <NavLink
      ref={setNodeRef}
      to={item.to}
      end={item.end}
      style={style}
      aria-label={item.label}
      title={collapsed ? item.label : undefined}
      className={({ isActive }) =>
        `focus-sidebar__item${item.extraClassName ? ` ${item.extraClassName}` : ''}${isActive ? ' is-active' : ''}${isDragging ? ' is-dragging' : ''}`
      }
      onClick={(event) => {
        navigationSound(event, isDragging)
        if (discoveryTarget) markDiscoveryNewTargetSeen(discoveryTarget)
      }}
      aria-describedby={attributes['aria-describedby']}
      aria-keyshortcuts="Space"
      {...listeners}
    >
      <item.Icon size={18} aria-hidden="true" />
      {!collapsed ? <span className="sidebar-reveal">{item.label}</span> : null}
      {discoveryTarget ? <DiscoveryNewBadge target={discoveryTarget} /> : null}
    </NavLink>
  )
}

const SidebarDndNav = ({ navRef, items, collapsed, ariaLabel, onOrderChange }: SidebarDndNavProps) => {
  const sensors = useSensors(
    useSensor(MouseSensor, {
      activationConstraint: {
        delay: 300,
        tolerance: 8,
      },
    }),
    // Touch scrolling stays native until a long press picks up the link.
    useSensor(TouchSensor, { activationConstraint: { delay: 300, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      // Enter follows the native link. Space picks it up for reordering.
      keyboardCodes: { start: ['Space'], cancel: ['Escape'], end: ['Space', 'Enter', 'Tab'] },
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  )

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    onOrderChange(String(active.id), String(over.id))
  }

  return (
    <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={handleDragEnd}>
      <nav ref={navRef} className="focus-sidebar__nav" aria-label={ariaLabel}>
        <ActiveIndicator selector=":scope > .focus-sidebar__item.is-active" />
        <SortableContext items={items.map((item) => item.id)} strategy={verticalListSortingStrategy}>
          {items.map((item) => (
            <SortableSidebarItem key={item.id} item={item} collapsed={collapsed} />
          ))}
        </SortableContext>
      </nav>
    </DndContext>
  )
}

export default SidebarDndNav
