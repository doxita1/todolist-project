import { getTodayKey } from '../shared/date'
import { Modal } from './Modal'
import { MonthCalendar } from './MonthCalendar'
import { useStore } from './store'

export default function MobileCalendarSheet({ date, select, close }: { date: string; select(date: string): void; close(): void }) {
  const { data } = useStore()
  return <Modal name="mobile-calendar-sheet" label="选择日期" close={close}>
    <div className="sheet-body"><MonthCalendar data={data} date={date} selected select={select} />
      <button className="quiet-btn" onClick={() => select(getTodayKey())}>回到今天</button>
    </div>
  </Modal>
}
