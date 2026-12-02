import { Modal } from './Modal'
import { MonthCalendar } from './MonthCalendar'
import { useStore } from './store'

export default function MobileCalendarSheet({ date, selected, select, close }: {
  date: string; selected: boolean; select(date: string): void; close(): void
}) {
  const { data } = useStore()
  return <Modal name="mobile-calendar-sheet" label="选择日期" close={close}>
    <div className="sheet-body"><MonthCalendar data={data} date={date} selected={selected} select={select} />
    </div>
  </Modal>
}
