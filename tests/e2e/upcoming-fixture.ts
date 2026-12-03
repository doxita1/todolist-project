import { addDays } from '../../src/shared/date'
import { addTodo } from '../../src/shared/domain'
import { createEmptyAppData } from '../../src/shared/validation'

export function upcomingSchedule(today: string) {
  let data = createEmptyAppData()
  for (const [days, title] of [
    [0, '整理今日笔记'], [10, '预订周末展览 #生活'], [1, '校对展册初稿 #设计'],
    [3, '确认纸样与装订 #设计'], [1, '归还图书 #阅读'],
  ] as const) {
    const { data: next, item } = addTodo(data, {
      date: addDays(today, days), bucket: 'day', rawTitle: title, priority: days === 3 ? 'high' : 'normal',
    })
    if (days === 3) item.subtasks = [
      { id: 'paper', title: '选纸', completed: true }, { id: 'binding', title: '确认装订', completed: false },
    ]
    data = next
  }
  return data
}

export function timedUpcomingSchedule(today: string) {
  const data = upcomingSchedule(today)
  const tomorrow = data.todos.filter(todo => todo.date === addDays(today, 1)).sort((left, right) => left.order - right.order)
  Object.assign(tomorrow[0], { dueTime: '16:00', estimateMinutes: 30 })
  Object.assign(tomorrow[1], { dueTime: '09:30', estimateMinutes: 45 })
  return data
}
