/** 3D 화면 위의 검색창과 알람 현황판 */
import { useState } from 'react'
import { CRACS, HALLS } from '../model/layout'
import { useApp } from '../store'
import { clock } from '../ui/format'
import { StatusIcon } from '../ui/parts'
import { search, type Hit } from './search'

export function Search({ onGo }: { onGo(hit: Hit): void }) {
  const hall = useApp((s) => s.hall)
  const [text, setText] = useState('')
  const hits = search(text, hall)
  const go = (h: Hit) => {
    setText('')
    onGo(h)
  }
  return (
    <form
      className="search"
      role="search"
      onSubmit={(e) => {
        e.preventDefault()
        if (hits[0]) go(hits[0])
      }}
      onKeyDown={(e) => e.key === 'Escape' && setText('')}
    >
      <div>
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 4 4" /></svg>
        <input type="text" aria-label="랙, 항온항습기, 홀 검색" placeholder="예: 3홀 A05, CRAC 7" value={text} onChange={(e) => setText(e.target.value)} />
        {text && <button type="button" aria-label="검색어 지우기" onClick={() => setText('')}>×</button>}
      </div>
      {text.trim() && (
        <ul>
          {hits.map((h) => <li key={h.label}><button type="button" onClick={() => go(h)}>{h.label}</button></li>)}
          {!hits.length && <li className="muted">찾는 랙이나 설비가 없습니다.</li>}
        </ul>
      )}
    </form>
  )
}

function Ring({ value, total, label, color }: { value: number; total: number; label: string; color: string }) {
  const C = 2 * Math.PI * 25
  return (
    <div className="ring">
      <svg viewBox="0 0 64 64" width="64" height="64" aria-hidden>
        <circle cx="32" cy="32" r="25" stroke="var(--line-2)" />
        {value > 0 && <circle cx="32" cy="32" r="25" stroke={color} strokeDasharray={`${(C * value) / total} ${C}`} transform="rotate(-90 32 32)" />}
      </svg>
      <b>{value}</b>
      <span>{label}</span>
    </div>
  )
}

const ROWS = 4

/** 지금 보는 범위의 발생 중인 알람. 확인하지 않은 것, 위험한 것, 최근 것부터 */
export function AlarmBoard({ halls, onGo }: { halls: number[]; onGo(hit: Omit<Hit, 'label'>): void }) {
  const state = useApp((s) => s.halls)
  const ack = useApp((s) => s.ack)
  const alarms = halls
    .flatMap((hall) => state[hall].alarms.filter((a) => a.cleared === undefined).map((a) => ({ ...a, hall })))
    .sort((a, b) => +a.acked - +b.acked || +(b.severity === 'critical') - +(a.severity === 'critical') || b.since - a.since)
  const acked = alarms.filter((a) => a.acked).length
  const left = alarms.length - acked
  return (
    <section className="board" aria-label="알람 현황">
      <div className="list">
        <h2>알람 현황</h2>
        {alarms.length ? (
          <table>
            <thead><tr><th>등급</th><th>시각</th><th>위치</th><th>내용</th><th>값</th></tr></thead>
            <tbody>
              {alarms.slice(0, ROWS).map((a) => {
                const crac = CRACS.findIndex((c) => c.id === a.key)
                return (
                  <tr key={a.id} className={a.acked ? 'acked' : undefined}>
                    <td><StatusIcon s={a.severity} /></td>
                    <td>{clock(a.since)}</td>
                    <td>{HALLS[a.hall].id}</td>
                    <td><button className="link" title={a.title} onClick={() => onGo({ hall: a.hall, rack: a.rack, crac: crac < 0 ? undefined : crac })}>{a.title}</button></td>
                    <td>{a.value}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : <p className="muted">발생 중인 알람이 없습니다.</p>}
        {alarms.length > ROWS && <p className="muted">외 {alarms.length - ROWS}건</p>}
      </div>
      <div className="acks">
        <h2>확인 내역</h2>
        <div className="rings">
          <Ring value={left} total={alarms.length} label="미확인" color="var(--warning)" />
          <Ring value={acked} total={alarms.length} label="확인" color="var(--good)" />
        </div>
        <button disabled={!left} onClick={() => halls.forEach((h) => ack(h))}>모두 확인</button>
      </div>
    </section>
  )
}
