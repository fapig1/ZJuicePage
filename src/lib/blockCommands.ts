import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { findMathRanges } from './math'

export const blocks = [
  ['h1', '一级标题', 'yijibiaoti yjbt bt heading title h1'],
  ['h2', '二级标题', 'erjibiaoti ejbt bt heading title h2'],
  ['h3', '三级标题', 'sanjibiaoti sjbt bt heading title h3'],
  ['callout','提示块','callout tishi ts tip'],
  ['warning','注意','zhuyi zy warning'],
  ['caution','警告','jinggao jg caution'],
  ['quote', '引用块', 'yinyongkuai yy quote'],
  ['task', '任务清单', 'renwuqingdan rw task todo'],
  ['bullet', '无序列表', 'wuxuliebiao wxlb lb bullet unordered list'],
  ['ordered', '有序列表', 'youxuliebiao yxlb lb ordered list'],
  ['codeblock', '代码块', 'daimakuai dm code'],
  ['mathblock', '公式块', 'gongshikuai gs math formula'],
  ['imageRow', '双图对照', '双图 并排 shuangtu st bingpai bp compare row'],
  ['image', '图片', 'tupian tp image picture'],
  ['table', '表格', 'biaoge bg table'],
  ['rule', '分割线', 'fengexian fg divider rule'],
  ['note', '行末留言', 'hangmoliuyan ly note comment'],
  ['answer', '折叠答案', 'zhediedaan da answer'],
] as const

export function filterBlocks(query: string) {
  const term = query.toLowerCase()
  const exact = blocks.filter(([, , keys]) => keys.split(' ').includes(term))
  return exact.length
    ? exact
    : blocks.filter(([, name, keys]) => name.includes(query) || keys.includes(term))
}

export function slashAt(state: EditorState) {
  const { head, empty } = state.selection.main
  if (!empty || state.readOnly) return
  const line = state.doc.lineAt(head)
  const prefix = line.text.slice(0, head - line.from)
  const match = /(?:^|\s)\/([\p{L}\d]*)$/u.exec(prefix)
  if (!match) return
  const from = head - match[1].length - 1
  for (let node = syntaxTree(state).resolveInner(from, 1); node; node = node.parent!) {
    if (/Code|Link|URL|Image/.test(node.name)) return
  }
  if (
    /\]\([^)]*$|\[[^\]]*$/.test(prefix) ||
    findMathRanges(state.doc.toString()).some((m) => m.from <= from && from < m.to)
  )
    return
  return { from, to: head, query: match[1] }
}
