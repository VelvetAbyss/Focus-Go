import { useMemo } from 'react'
import { usePreferences } from '../../shared/prefs/usePreferences'
import type { LanguageCode } from '../../shared/i18n/types'

type ProjectsMessages = {
  tabs: {
    overview: string
    tasks: string
    timeline: string
    people: string
    notes: string
  }
  page: {
    title: string
    subtitle: string
    newProject: string
    searchPlaceholder: string
    openMatch: string
    matches: string
    browseProjects: string
    previousProject: string
    nextProject: string
    projectPosition: string
    clearSearch: string
    noResults: string
    resetFilters: string
    viewMode: string
    detailView: string
    gridView: string
    listView: string
    filter: string
    loading: string
    emptyTitle: string
    emptyDesc: string
    createFirst: string
    cardOwner: string
    cardUnassigned: string
    cardTimeline: string
    unscheduled: string
    filters: string
    progressCaption: string
    scheduleTask: string
    moreActions: string
    cardTBD: string
    cardProgress: string
    cardNextAction: string
    cardNextActionDefault: string
    cardOpenWorkspace: string
    cardOverdue: string
    cardPriority: string
  }
  filter: {
    statusLabel: string
    priorityLabel: string
    healthLabel: string
    all: string
    allPriorities: string
    allHealth: string
    planning: string
    active: string
    blocked: string
    done: string
    archived: string
    high: string
    medium: string
    low: string
    onTrack: string
    atRisk: string
  }
  health: {
    onTrack: string
    atRisk: string
    blocked: string
  }
  status: {
    planning: string
    active: string
    blocked: string
    done: string
    archived: string
  }
  roles: {
    owner: string
    collaborator: string
    reviewer: string
    external: string
  }
  detail: {
    back: string
    setDates: string,
    editTitle: string
    edit: string
    archiveTitle: string
    archive: string
    deleteTitle: string
    delete: string
    deleteConfirm: string
    cancel: string
    addTask: string
    noDescription: string
    unassigned: string
    statTotal: string
    statDone: string
    statActive: string
    statOverdue: string
    projectSections: string
    statTotalTasks: string
    statCompleted: string
    statInProgress: string
    statOverdueLabel: string
    nextAction: string
    nextActionDefault: string
    editHint: string
    createNote: string
    createFirstNote: string
    notesEmptyTitle: string
    noMatchingNotes: string
    notesEmptyHint: string
    untitledNote: string
    update: string
    risksBlockers: string
    overdueWarning: string
    noRisks: string
    recentActivity: string
    noActivity: string
    loading: string
    notFound: string
    allStatus: string
    inProgress: string
    allOwners: string
    noTasksFiltered: string
    timeline: string
    week: string
    month: string
    year: string
    noTasksScheduled: string
    team: string
    addPerson: string
    tasks: string
    noContactInfo: string
    noTeamMembers: string
    notes: string
    searchNotes: string
    open: string
    unlink: string
    unlinkNote: string
    unlinkHint: string
    unlinkFailed: string
    noLinkedNotes: string
    progressComplete: string
    activityTaskCompleted: string
    activityTaskUpdated: string
    activityTeamMember: string
    activityNoteLinked: string
  }
  dialog: {
    projectEyebrow: string
    editProject: string
    newProject: string
    sectionBasic: string
    sectionTime: string
    sectionStyle: string
    fieldColor: string
    fieldTitle: string
    titlePlaceholder: string
    fieldGoal: string
    goalPlaceholder: string
    fieldDescription: string
    descPlaceholder: string
    fieldStatus: string
    fieldPriority: string
    fieldOwner: string
    unassigned: string
    fieldStartDate: string
    fieldDueDate: string
    fieldNextAction: string
    nextActionPlaceholder: string
    fieldRiskSummary: string
    riskPlaceholder: string
    cancel: string
    saveChanges: string
    createProject: string
    done: string
    peopleEyebrow: string
    editPerson: string
    addPerson: string
    fromContacts: string
    searchContacts: string
    noContactsMatch: string
    orFillManually: string
    fieldName: string
    namePlaceholder: string
    sharePhoto: string
    sharedPhoto: string
    photoMissing: string
    avatarLocal: string
    avatarFailed: string
    avatarUpload: string
    avatarRegenerate: string
    avatarRemove: string
    personDetail: string
    personDetailEyebrow: string
    linkedTasks: string
    fieldRole: string
    roleOwner: string
    roleCollaborator: string
    roleReviewer: string
    roleExternal: string
    fieldPhone: string
    phonePlaceholder: string
    fieldEmail: string
    emailPlaceholder: string
    fieldNote: string
    notePlaceholder: string
    savePerson: string
    tasksEyebrow: string
    editTask: string
    addTask: string
    taskTitlePlaceholder: string
    taskDescPlaceholder: string
    taskStatusTodo: string
    taskStatusInProgress: string
    taskStatusDone: string
    saveTask: string
    priorityHigh: string
    priorityMedium: string
    priorityLow: string
    statusPlanning: string
    statusActive: string
    statusBlocked: string
    statusDone: string
    statusArchived: string
    moreOptions: string
    fewerOptions: string
    dueQuickToday: string
    dueQuickTomorrow: string
    dueQuickWeekend: string
    dueQuickNextWeek: string
    dueQuickIn30Days: string
    dueCustom: string
    dueClear: string
    invalidRange: string
    closeForm: string
    retrySave: string
    saveFailed: string
    discardDraft: string
    titleRequiredHint: string
    savedJustNow: string
    savedAgo: string
    pillStatus: string
    pillPriority: string
    pillOwner: string
    pillDue: string
    pillColor: string
    pillStart: string
    descriptionPlaceholderShort: string
    goalPlaceholderShort: string
    titlePlaceholderHero: string
  }
}

const messages: Record<LanguageCode, ProjectsMessages> = {
  en: {
    tabs: {
      overview: 'Overview',
      tasks: 'Tasks',
      timeline: 'Timeline',
      people: 'People',
      notes: 'Notes',
    },
    page: {
      title: 'Projects',
      subtitle: 'Dedicated workspace for complex projects with clear goals and timelines',
      newProject: 'New Project',
      searchPlaceholder: 'Search projects or people',
      openMatch: 'Open',
      matches: '{{n}} found',
      browseProjects: 'Browse results',
      previousProject: 'Previous project',
      nextProject: 'Next project',
      projectPosition: 'Project {{n}} of {{total}}',
      clearSearch: 'Clear search',
      noResults: 'No matching projects',
      resetFilters: 'Clear search and filters',
      viewMode: 'View mode',
      detailView: 'Detail view',
      gridView: 'Grid view',
      listView: 'List view',
      filter: 'Filter',
      loading: 'Loading projects…',
      emptyTitle: 'No projects yet',
      emptyDesc: 'Create your first project workspace to organize tasks, people, timelines, and notes in one place.',
      createFirst: 'Create First Project',
      cardOwner: 'Owner',
      cardUnassigned: 'Unassigned',
      cardTimeline: 'Timeline',
      unscheduled: 'Unscheduled',
      filters: 'Filters',
      progressCaption: 'Progress',
      scheduleTask: 'Schedule a task',
      moreActions: 'More',
      cardTBD: 'TBD',
      cardProgress: 'Progress',
      cardNextAction: 'Next Action',
      cardNextActionDefault: 'Review current plan',
      cardOpenWorkspace: 'Open workspace',
      cardOverdue: 'overdue',
      cardPriority: '{p} priority',
    },
    filter: {
      statusLabel: 'Status',
      priorityLabel: 'Priority',
      healthLabel: 'Health',
      all: 'All',
      allPriorities: 'All priorities',
      allHealth: 'Any health',
      planning: 'Planning',
      active: 'Active',
      blocked: 'Blocked',
      done: 'Done',
      archived: 'Archived',
      high: 'High',
      medium: 'Medium',
      low: 'Low',
      onTrack: 'On Track',
      atRisk: 'At Risk',
    },
    health: {
      onTrack: 'On Track',
      atRisk: 'At Risk',
      blocked: 'Blocked',
    },
    status: {
      planning: 'Planning',
      active: 'Active',
      blocked: 'Blocked',
      done: 'Done',
      archived: 'Archived',
    },
    roles: {
      owner: 'Owner',
      collaborator: 'Collaborator',
      reviewer: 'Reviewer',
      external: 'External',
    },
    detail: {
      back: 'Projects',
      setDates: 'Set dates',
      editTitle: 'Edit project',
      edit: 'Edit',
      archiveTitle: 'Archive project',
      archive: 'Archive',
      deleteTitle: 'Delete project',
      delete: 'Delete',
      deleteConfirm: 'Delete “{title}”? This cannot be undone.',
      cancel: 'Cancel',
      addTask: 'Add Task',
      noDescription: 'No project description yet.',
      unassigned: 'Unassigned',
      statTotal: 'Total',
      statDone: 'Done',
      statActive: 'Active',
      statOverdue: 'Overdue',
      projectSections: 'Project sections',
      statTotalTasks: 'TOTAL TASKS',
      statCompleted: 'COMPLETED',
      statInProgress: 'IN PROGRESS',
      statOverdueLabel: 'OVERDUE',
      nextAction: 'Next Action',
      nextActionDefault: 'Define the next meaningful step to move this project forward.',
      editHint: 'Click to edit',
      createNote: 'New note',
      createFirstNote: 'Create your first note',
      notesEmptyTitle: 'No project notes yet',
      noMatchingNotes: 'No matching notes',
      notesEmptyHint: 'Capture meeting notes, decisions, or specs — they\'ll auto-link to this project.',
      untitledNote: 'Untitled',
      update: 'Update →',
      risksBlockers: 'Risks & Blockers',
      overdueWarning: '{{count}} task(s) are overdue and need attention.',
      noRisks: 'No critical risks recorded. Looking good!',
      recentActivity: 'Recent Activity',
      noActivity: 'No activity recorded yet.',
      loading: 'Loading project…',
      notFound: 'Project not found',
      allStatus: 'All Status',
      inProgress: 'In Progress',
      allOwners: 'All Owners',
      noTasksFiltered: 'No tasks match the current filters.',
      timeline: 'Timeline',
      week: 'Week',
      month: 'Month',
      year: 'Year',
      noTasksScheduled: 'No tasks scheduled yet.',
      team: 'Project members',
      addPerson: 'Add Person',
      tasks: 'tasks',
      noContactInfo: 'No contact info',
      noTeamMembers: 'No team members yet. Add people to assign tasks.',
      notes: 'Notes',
      searchNotes: 'Search notes…',
      open: 'Open',
      unlink: 'Unlink',
      unlinkNote: 'Unlink “{{title}}” from this project?',
      unlinkHint: 'The note will stay in Notes and in any other projects.',
      unlinkFailed: 'Could not unlink this note. Please try again.',
      noLinkedNotes: 'No linked notes yet. Tag a note with project:{{id}} to link it here.',
      progressComplete: '{{progress}}% complete',
      activityTaskCompleted: '{{title}} completed',
      activityTaskUpdated: 'Task updated: {{title}}',
      activityTeamMember: 'Team member: {{name}}',
      activityNoteLinked: 'Note linked: {{title}}',
    },
    dialog: {
      projectEyebrow: 'Project',
      editProject: 'Edit Project',
      newProject: 'New Project',
      sectionBasic: 'Basics',
      sectionTime: 'Time & Owner',
      sectionStyle: 'Status & Style',
      fieldColor: 'Project Color',
      fieldTitle: 'Title',
      titlePlaceholder: 'Focus&go v2 Launch',
      fieldGoal: 'Goal',
      goalPlaceholder: 'Launch the next major version smoothly',
      fieldDescription: 'Description',
      descPlaceholder: 'Describe the project and what success looks like.',
      fieldStatus: 'Status',
      fieldPriority: 'Priority',
      fieldOwner: 'Owner',
      unassigned: 'Unassigned',
      fieldStartDate: 'Start Date',
      fieldDueDate: 'Due Date',
      fieldNextAction: 'Next Action',
      nextActionPlaceholder: 'Complete API integration testing',
      fieldRiskSummary: 'Risk Summary',
      riskPlaceholder: 'Timeline may be tight for final user testing.',
      cancel: 'Cancel',
      done: 'Done',
      saveChanges: 'Save Changes',
      createProject: 'Create Project',
      peopleEyebrow: 'People',
      editPerson: 'Edit Person',
      addPerson: 'Add Person',
      fromContacts: 'From Contacts',
      searchContacts: 'Search contacts…',
      noContactsMatch: 'No contacts match',
      orFillManually: 'or fill in manually',
      fieldName: 'Name',
      namePlaceholder: 'Sarah Chen',
      avatarFailed: 'Could not load the image. Choose a valid image up to 8 MB.',
      sharePhoto: 'Sync this photo across my devices',
      sharedPhoto: 'Photo sync is on',
      photoMissing: 'Photo unavailable here. Choose a new image or sync it from the original device.',
      avatarLocal: 'Photos stay on this device.',
      avatarUpload: 'Upload',
      avatarRegenerate: 'Regenerate',
      avatarRemove: 'Remove',
      personDetail: 'Member detail',
      personDetailEyebrow: 'Team member',
      linkedTasks: 'Linked tasks',
      fieldRole: 'Role',
      roleOwner: 'Owner',
      roleCollaborator: 'Collaborator',
      roleReviewer: 'Reviewer',
      roleExternal: 'External',
      fieldPhone: 'Phone',
      phonePlaceholder: '+1 (555) 123-4567',
      fieldEmail: 'Email',
      emailPlaceholder: 'sarah@focusgo.com',
      fieldNote: 'Note',
      notePlaceholder: 'Owns launch decisions',
      savePerson: 'Save Person',
      tasksEyebrow: 'Tasks',
      editTask: 'Edit Task',
      addTask: 'Add Task',
      taskTitlePlaceholder: 'Complete API integration testing',
      taskDescPlaceholder: 'Describe what needs to happen next.',
      taskStatusTodo: 'Todo',
      taskStatusInProgress: 'In Progress',
      taskStatusDone: 'Done',
      saveTask: 'Save Task',
      priorityHigh: 'High',
      priorityMedium: 'Medium',
      priorityLow: 'Low',
      statusPlanning: 'Planning',
      statusActive: 'Active',
      statusBlocked: 'Blocked',
      statusDone: 'Done',
      statusArchived: 'Archived',
      moreOptions: 'More options',
      fewerOptions: 'Fewer options',
      dueQuickToday: 'Today',
      dueQuickTomorrow: 'Tomorrow',
      dueQuickWeekend: 'This weekend',
      dueQuickNextWeek: 'Next Monday',
      dueQuickIn30Days: 'In 30 days',
      dueCustom: 'Pick a date',
      dueClear: 'Clear',
      invalidRange: 'The due date cannot precede the start date.',
      closeForm: 'Close',
      retrySave: 'Retry save',
      saveFailed: 'Could not save your changes. Try again.',
      discardDraft: 'Discard unsaved changes',
      titleRequiredHint: 'A title is needed',
      savedJustNow: 'Saved · just now',
      savedAgo: 'Saved · {{n}}s ago',
      pillStatus: 'Status',
      pillPriority: 'Priority',
      pillOwner: 'Owner',
      pillDue: 'Due date',
      pillColor: 'Color',
      pillStart: 'Start date',
      descriptionPlaceholderShort: 'What does success look like?',
      goalPlaceholderShort: 'Add a goal (optional)',
      titlePlaceholderHero: 'Untitled project',
    },
  },
  zh: {
    tabs: {
      overview: '概览',
      tasks: '任务',
      timeline: '时间线',
      people: '成员',
      notes: '笔记',
    },
    page: {
      title: '项目',
      subtitle: '专为复杂项目打造的专属工作区，目标清晰，时间线明确',
      newProject: '新建项目',
      searchPlaceholder: '搜索项目或成员',
      openMatch: '打开',
      matches: '{{n}} 项',
      browseProjects: '浏览筛选结果',
      previousProject: '上一个项目',
      nextProject: '下一个项目',
      projectPosition: '第 {{n}} 项，共 {{total}} 项',
      clearSearch: '清除搜索',
      noResults: '没有匹配的项目',
      resetFilters: '清除搜索和筛选',
      viewMode: '视图模式',
      detailView: '详情视图',
      gridView: '网格视图',
      listView: '列表视图',
      filter: '筛选',
      loading: '加载项目中…',
      emptyTitle: '还没有项目',
      emptyDesc: '创建第一个项目工作区，在一个地方管理任务、成员、时间线和笔记。',
      createFirst: '创建第一个项目',
      cardOwner: '负责人',
      cardUnassigned: '未分配',
      cardTimeline: '时间线',
      unscheduled: '未排期',
      filters: '筛选',
      progressCaption: '进度',
      scheduleTask: '给任务排期',
      moreActions: '更多',
      cardTBD: '待定',
      cardProgress: '进度',
      cardNextAction: '下一步',
      cardNextActionDefault: '回顾当前计划',
      cardOpenWorkspace: '打开工作区',
      cardOverdue: '逾期',
      cardPriority: '{p}优先级',
    },
    filter: {
      statusLabel: '状态',
      priorityLabel: '优先级',
      healthLabel: '健康度',
      all: '全部',
      allPriorities: '全部优先级',
      allHealth: '全部健康度',
      planning: '规划中',
      active: '进行中',
      blocked: '受阻',
      done: '已完成',
      archived: '已归档',
      high: '高',
      medium: '中',
      low: '低',
      onTrack: '正常',
      atRisk: '有风险',
    },
    health: {
      onTrack: '正常',
      atRisk: '有风险',
      blocked: '受阻',
    },
    status: {
      planning: '规划中',
      active: '进行中',
      blocked: '受阻',
      done: '已完成',
      archived: '已归档',
    },
    roles: {
      owner: '负责人',
      collaborator: '协作者',
      reviewer: '审阅人',
      external: '外部成员',
    },
    detail: {
      back: '项目',
      setDates: '设置日期',
      editTitle: '编辑项目',
      edit: '编辑',
      archiveTitle: '归档项目',
      archive: '归档',
      deleteTitle: '删除项目',
      delete: '删除',
      deleteConfirm: '删除“{title}”？此操作不可撤销。',
      cancel: '取消',
      addTask: '添加任务',
      noDescription: '暂无项目描述。',
      unassigned: '未分配',
      statTotal: '总计',
      statDone: '已完成',
      statActive: '进行中',
      statOverdue: '已逾期',
      projectSections: '项目分区',
      statTotalTasks: '任务总数',
      statCompleted: '已完成',
      statInProgress: '进行中',
      statOverdueLabel: '已逾期',
      nextAction: '下一步',
      nextActionDefault: '明确推动项目向前的下一个关键步骤。',
      editHint: '点击文本即可编辑',
      createNote: '新建笔记',
      createFirstNote: '创建第一条笔记',
      notesEmptyTitle: '还没有项目笔记',
      noMatchingNotes: '没有匹配的笔记',
      notesEmptyHint: '记录会议、决策、规格等——它们会自动关联到这个项目。',
      untitledNote: '未命名笔记',
      update: '更新 →',
      risksBlockers: '风险与阻碍',
      overdueWarning: '{{count}} 个任务已逾期，需要处理。',
      noRisks: '暂无严重风险，一切顺利！',
      recentActivity: '近期动态',
      noActivity: '暂无活动记录。',
      loading: '加载项目中…',
      notFound: '未找到项目',
      allStatus: '全部状态',
      inProgress: '进行中',
      allOwners: '全部负责人',
      noTasksFiltered: '没有符合当前筛选条件的任务。',
      timeline: '时间线',
      week: '周',
      month: '月',
      year: '年',
      noTasksScheduled: '暂无已排期的任务。',
      team: '项目成员',
      addPerson: '添加成员',
      tasks: '个任务',
      noContactInfo: '无联系方式',
      noTeamMembers: '还没有团队成员，添加成员后可分配任务。',
      notes: '笔记',
      searchNotes: '搜索笔记…',
      open: '打开',
      unlink: '取消关联',
      unlinkNote: '将“{{title}}”移出此项目？',
      unlinkHint: '笔记会保留在笔记库中，其他项目的关联也会保留。',
      unlinkFailed: '未能取消关联，请重试。',
      noLinkedNotes: '暂无关联笔记。在笔记中添加标签 project:{{id}} 即可关联。',
      progressComplete: '{{progress}}% 已完成',
      activityTaskCompleted: '{{title}} 已完成',
      activityTaskUpdated: '任务更新：{{title}}',
      activityTeamMember: '团队成员：{{name}}',
      activityNoteLinked: '已关联笔记：{{title}}',
    },
    dialog: {
      projectEyebrow: '项目',
      editProject: '编辑项目',
      newProject: '新建项目',
      sectionBasic: '基本信息',
      sectionTime: '时间与负责人',
      sectionStyle: '状态与样式',
      fieldColor: '项目颜色',
      fieldTitle: '标题',
      titlePlaceholder: 'Focus&go v2 发布',
      fieldGoal: '目标',
      goalPlaceholder: '顺利发布下一个重要版本',
      fieldDescription: '描述',
      descPlaceholder: '描述项目内容及成功的标准。',
      fieldStatus: '状态',
      fieldPriority: '优先级',
      fieldOwner: '负责人',
      unassigned: '未分配',
      fieldStartDate: '开始日期',
      fieldDueDate: '截止日期',
      fieldNextAction: '下一步',
      nextActionPlaceholder: '完成 API 集成测试',
      fieldRiskSummary: '风险摘要',
      riskPlaceholder: '最终用户测试的时间可能比较紧张。',
      cancel: '取消',
      done: '完成',
      saveChanges: '保存更改',
      createProject: '创建项目',
      peopleEyebrow: '成员',
      editPerson: '编辑成员',
      addPerson: '添加成员',
      fromContacts: '从联系人导入',
      searchContacts: '搜索联系人…',
      noContactsMatch: '没有匹配的联系人',
      orFillManually: '或手动填写',
      fieldName: '姓名',
      namePlaceholder: '陈晓明',
      avatarFailed: '图片加载失败，请选择不超过 8 MB 的有效图片。',
      sharePhoto: '将这张照片同步到我的其他设备',
      sharedPhoto: '已开启照片同步',
      photoMissing: '这台设备没有原图。可重新选图，或在原设备开启同步。',
      avatarLocal: '照片仅保存在当前设备。',
      avatarUpload: '上传图片',
      avatarRegenerate: '重新生成',
      avatarRemove: '移除',
      personDetail: '成员详情',
      personDetailEyebrow: '团队成员',
      linkedTasks: '关联任务',
      fieldRole: '角色',
      roleOwner: '负责人',
      roleCollaborator: '协作者',
      roleReviewer: '审核者',
      roleExternal: '外部人员',
      fieldPhone: '电话',
      phonePlaceholder: '+86 138 0000 0000',
      fieldEmail: '邮箱',
      emailPlaceholder: 'example@focusgo.com',
      fieldNote: '备注',
      notePlaceholder: '负责发布决策',
      savePerson: '保存成员',
      tasksEyebrow: '任务',
      editTask: '编辑任务',
      addTask: '添加任务',
      taskTitlePlaceholder: '完成 API 集成测试',
      taskDescPlaceholder: '描述下一步需要做的事情。',
      taskStatusTodo: '待办',
      taskStatusInProgress: '进行中',
      taskStatusDone: '已完成',
      saveTask: '保存任务',
      priorityHigh: '高',
      priorityMedium: '中',
      priorityLow: '低',
      statusPlanning: '规划中',
      statusActive: '进行中',
      statusBlocked: '受阻',
      statusDone: '已完成',
      statusArchived: '已归档',
      moreOptions: '更多选项',
      fewerOptions: '收起',
      dueQuickToday: '今天',
      dueQuickTomorrow: '明天',
      dueQuickWeekend: '本周末',
      dueQuickNextWeek: '下周一',
      dueQuickIn30Days: '+30 天',
      dueCustom: '自定义',
      dueClear: '清除',
      invalidRange: '截止日期不能早于开始日期。',
      closeForm: '关闭',
      retrySave: '重新保存',
      saveFailed: '保存失败，请重试。',
      discardDraft: '放弃未保存的修改',
      titleRequiredHint: '需要一个标题',
      savedJustNow: '已保存 · 刚刚',
      savedAgo: '已保存 · {{n}} 秒前',
      pillStatus: '状态',
      pillPriority: '优先级',
      pillOwner: '负责人',
      pillDue: '截止日期',
      pillColor: '颜色',
      pillStart: '开始日期',
      descriptionPlaceholderShort: '怎样算成功？',
      goalPlaceholderShort: '加一个目标（可选）',
      titlePlaceholderHero: '未命名项目',
    },
  },
}

const interpolate = (template: string, values?: Record<string, string | number>) => {
  if (!values) return template
  return template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key: string) => String(values[key] ?? `{{${key}}}`))
}

export type ProjectsI18n = ProjectsMessages & {
  t: (template: string, values?: Record<string, string | number>) => string
}

export const useProjectsI18n = () => {
  const { language } = usePreferences()
  return useMemo(() => {
    const m = messages[language] ?? messages.en
    return { ...m, t: interpolate }
  }, [language])
}
