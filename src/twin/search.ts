/** 3D 화면의 검색. "3홀 A05", "crac 7", "11홀"처럼 찾는다. */
import { CRACS, HALLS, RACKS } from '../model/layout'

export interface Hit {
  hall: number
  rack?: number
  crac?: number
  label: string
}

/** 홀을 적지 않으면 지금 보는 홀부터 찾는다 */
export function search(text: string, current: number, limit = 7): Hit[] {
  const q = text.toUpperCase().replace(/항온항습기/g, 'CRAC')
  const hall = /(\d+)\s*홀/.exec(q)
  const rest = q.replace(/\d+\s*홀/, '').replace(/[\s-]/g, '')
  if (!hall && !rest) return []
  const halls = hall ? HALLS.filter((h) => h.id === `${+hall[1]}홀`) : [HALLS[current], ...HALLS.filter((h) => h.index !== current)]
  if (!rest) return halls.map((h) => ({ hall: h.index, label: `${h.id} ${h.name}` }))
  const unit = /^CRAC0*(\d*)$/.exec(rest)
  const hits: Hit[] = []
  for (const h of halls) {
    if (unit) for (const c of CRACS) {
      if (!unit[1] || c.index + 1 === +unit[1]) hits.push({ hall: h.index, crac: c.index, label: `${h.id} ${c.id}` })
    }
    else for (const r of RACKS) if (r.id.startsWith(rest)) hits.push({ hall: h.index, rack: r.index, label: `${h.id} ${r.id}` })
    if (hits.length >= limit) break
  }
  return hits.slice(0, limit)
}
