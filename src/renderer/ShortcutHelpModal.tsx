import { Modal } from './Modal'

const navigation = [
  ['Ctrl+N 或 /', '快记待办'],
  ['Ctrl+K / Ctrl+F', '全局搜索'],
  ['Ctrl+E', '每日总结'],
  ['Ctrl + Z', '撤销上一步操作'],
  ['Ctrl + Shift + Z', '重做上一步操作'],
  ['Alt + ← / →', '切换前一天 / 后一天'],
  ['Alt + T', '回到今天'],
  ['Alt + N', '展开 / 收起今日便签'],
  ['Alt + W', '展开 / 收起七日周览'],
  ['Alt + P', '打开本周规划'],
  ['Alt + 1 / 2 / 3 / 4', '切换今天 / 近期 / 待定池 / 历史总结'],
  ['Ctrl+Shift+Space', '全局快记浮窗'],
  ['?', '快捷键速查'],
]
const list = [
  ['Alt + F', '当前清单关键词筛选'],
  ['J / K 或 ↑ / ↓', '上下选择'],
  ['Space / X', '勾选完成'],
  ['E / Enter', '行内编辑'],
  ['D', '展开子步骤与备注'],
  ['Alt + E', '展开 / 收起全部待办详情'],
  ['F', '单任务专注'],
  ['S', '标星重要'],
  ['T', '顺延明日 / 排入今天'],
  ['I', '移入待定池'],
  ['Delete / Backspace', '删除（可撤销）'],
  ['Esc', '清除选择'],
]
const syntax = [
  ['09:00 / 下午3点半', '计划时间'],
  ['~30m / ~1.5h', '预计耗时'],
  ['每天 / 工作日 / 每周 / 每月', '循环重复'],
  ['明天 / 3天后 / 本周末 / 月底', '自动排期'],
  ['#标签', '自动分类'],
  ['! / !重要', '标为重要'],
]

function Group({ title, entries }: { title: string; entries: string[][] }) {
  return <section>
    <h3>{title}</h3>
    <dl>{entries.map(([keys, action]) => (
      <div key={keys}><dt><kbd>{keys}</kbd></dt><dd>{action}</dd></div>
    ))}</dl>
  </section>
}

export default function ShortcutHelpModal({ close }: { close: () => void }) {
  return <Modal name="shortcut-help-modal" label="快捷键速查" close={close}>
    <header className="sheet-head"><h2>快捷键速查</h2></header>
    <div className="sheet-body shortcut-groups">
      <div><Group title="全局导航" entries={navigation} /><Group title="快记行内语法" entries={syntax} /></div>
      <Group title="列表键盘流" entries={list} />
    </div>
  </Modal>
}
