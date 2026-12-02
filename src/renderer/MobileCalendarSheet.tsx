import { getTodayKey } from '../shared/date'
import { Modal } from './Modal'
import { MonthCalendar } from './MonthCalendar'

export function MobileCalendarSheet({ date, select, close }: { date: string; select(date: string): void; close(): void }) {
  return <Modal name="mobile-calendar-sheet" label="选择日期" close={close}>
    <div className="sheet-body"><MonthCalendar date={date} selected select={select} />
      <button className="quiet-btn" onClick={() => select(getTodayKey())}>回到今天</button>
    </div>
  </Modal>
}
