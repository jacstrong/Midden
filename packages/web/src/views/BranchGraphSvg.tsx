import type { ReactNode } from 'react';
import { fmtTs, G, hostName, type CaseState, type GraphLayout, type TzMode } from '@midden/core';
import { trunc } from '../lib/format';

export interface BranchGraphSvgProps {
  state: CaseState;
  layout: GraphLayout;
  tz: TzMode;
  /** Only these events are drawn (a replay in progress); omitted draws them all. */
  visible?: ReadonlySet<string> | undefined;
  /** The event a replay just reached, drawn with a pulse. */
  current?: string | null | undefined;
  onSelect?: ((eventId: string) => void) | undefined;
  /** Drawn inside the graph body, after the SVG: the event rows in the graph view. */
  children?: ReactNode;
  /** Only the lane headings, for a copy pinned above a kiosk's moving graph. */
  headOnly?: boolean | undefined;
}

/**
 * The branch graph's lane headings and drawing: one lane per host, a node per event and a
 * curve per pivot. Shared by the graph view and the attack replay, which reveals events one
 * by one through `visible`.
 */
export function BranchGraphSvg({
  state,
  layout,
  tz,
  visible,
  current,
  onSelect,
  children,
  headOnly,
}: BranchGraphSvgProps) {
  const { lanes, groups, nodes, pivots, breaks, width, height } = layout;
  const headH = groups.length ? 142 : 120;
  const shown = (id: string): boolean => !visible || visible.has(id);
  // During a replay a lane's spine grows with the events revealed on it.
  const spineOf = (key: string, full: [number, number] | null): [number, number] | null => {
    if (!visible || !full) return full;
    const ys = nodes
      .filter((n) => (n.event.hostId || '__none') === key && visible.has(n.event.id))
      .map((n) => n.y);
    return ys.length ? [Math.min(...ys), Math.max(...ys)] : null;
  };

  return (
    <>
      <div className="lanehead" style={{ height: headH }}>
        {groups.map((g) => {
          // A group's band runs halfway into the gap on each side, so a one-lane group
          // still has room for a subnet label.
          const half = (G.LW + G.GAP) / 2;
          const left = Math.max(0, g.x0 - half + 4);
          return (
            <div
              key={'grp' + g.key}
              className="lanegrp"
              title={g.label}
              data-testid="graph-lane-group"
              style={{ left, width: g.x1 + half - 4 - left, color: g.color ?? 'var(--dim)' }}
            >
              {g.label}
            </div>
          );
        })}
        {lanes.map((l) => {
          const live = spineOf(l.key, l.spine) !== null || !visible;
          return (
            <div key={l.key} style={{ opacity: live ? 1 : 0.35, transition: 'opacity .4s' }}>
              <div
                className="lanelbl"
                title={l.meta.name + (l.meta.ip ? ' · ' + l.meta.ip : '')}
                style={{ left: l.x + 4, color: l.meta.color }}
              >
                <b>{trunc(l.meta.name, 20)}</b>
                {l.meta.ip && <s>{l.meta.ip}</s>}
              </div>
              <div
                style={{
                  position: 'absolute',
                  bottom: 0,
                  left: l.x - 3,
                  width: 6,
                  height: 6,
                  background: l.meta.color,
                }}
              />
            </div>
          );
        })}
      </div>
      {!headOnly && (
        <div className="gbody" style={{ height }}>
          <div className="seps">
            {breaks.map((b) => (
              <div key={b.label}>
                <div className="daysep" style={{ top: b.y }} />
                <div className="daylbl" style={{ top: b.y - 7, left: width + 10 }}>
                  {b.label}
                </div>
              </div>
            ))}
          </div>
          <svg className="gsvg" width={width} height={height} viewBox={`0 0 ${width} ${height}`}>
            <defs>
              <marker
                id="mArrow"
                viewBox="0 0 8 8"
                refX="6"
                refY="4"
                markerWidth="6"
                markerHeight="6"
                orient="auto"
              >
                <path d="M0,0 L8,4 L0,8 z" fill="#ff2e88" />
              </marker>
            </defs>
            {groups.slice(1).map((g, i) => (
              <line
                key={'gs' + g.key}
                x1={(groups[i]!.x1 + g.x0) / 2}
                y1={0}
                x2={(groups[i]!.x1 + g.x0) / 2}
                y2={height}
                stroke="rgba(120, 200, 255, 0.16)"
                strokeDasharray="2 4"
              />
            ))}
            {lanes.map((l) => (
              <line
                key={'g' + l.key}
                x1={l.x}
                y1={0}
                x2={l.x}
                y2={height}
                stroke={l.meta.color}
                strokeOpacity={0.09}
                strokeWidth={1}
              />
            ))}
            {lanes.map((l) => {
              const spine = spineOf(l.key, l.spine);
              return (
                spine && (
                  <g key={'s' + l.key}>
                    <line
                      x1={l.x}
                      y1={spine[0]}
                      x2={l.x}
                      y2={spine[1]}
                      stroke={l.meta.color}
                      strokeOpacity={0.18}
                      strokeWidth={7}
                      strokeLinecap="round"
                    />
                    <line
                      x1={l.x}
                      y1={spine[0]}
                      x2={l.x}
                      y2={spine[1]}
                      stroke={l.meta.color}
                      strokeOpacity={0.85}
                      strokeWidth={1.6}
                    />
                    <circle
                      cx={l.x}
                      cy={spine[0] - 14}
                      r={2.5}
                      fill={l.meta.color}
                      fillOpacity={0.8}
                    />
                    <line
                      x1={l.x - 4}
                      y1={spine[1] + 13}
                      x2={l.x + 4}
                      y2={spine[1] + 13}
                      stroke={l.meta.color}
                      strokeOpacity={0.6}
                      strokeWidth={1.6}
                    />
                  </g>
                )
              );
            })}
            {pivots
              .filter((p) => shown(p.eventId))
              .map((p) => (
                <g key={'p' + p.eventId} className={visible ? 'replay-in' : undefined}>
                  <path
                    d={`M${p.from.x},${p.from.y} C${p.c1.x},${p.c1.y} ${p.c2.x},${p.c2.y} ${p.to.x},${p.to.y}`}
                    fill="none"
                    stroke="#ff2e88"
                    strokeWidth={1.5}
                    strokeDasharray="5 3"
                    strokeOpacity={0.9}
                    markerEnd="url(#mArrow)"
                  />
                  <circle cx={p.from.x} cy={p.from.y} r={3} fill="#ff2e88" />
                </g>
              ))}
            {nodes
              .filter((n) => shown(n.event.id))
              .map((n) => (
                <g
                  key={n.event.id}
                  data-testid="graph-node"
                  className={visible ? 'replay-in' : undefined}
                >
                  {(n.selected || current === n.event.id) && (
                    <circle
                      className={current === n.event.id ? 'replay-pulse' : undefined}
                      cx={n.x}
                      cy={n.y}
                      r={n.r + 7}
                      fill="none"
                      stroke="#22e8ff"
                      strokeWidth={1.2}
                      strokeOpacity={0.9}
                    />
                  )}
                  {n.event.key && (
                    <circle
                      cx={n.x}
                      cy={n.y}
                      r={n.r + 4}
                      fill="none"
                      stroke="#ffb020"
                      strokeWidth={1.2}
                      strokeDasharray="2 3"
                    />
                  )}
                  <circle cx={n.x} cy={n.y} r={n.r + 3} fill={n.fill} fillOpacity={0.22} />
                  <circle
                    cx={n.x}
                    cy={n.y}
                    r={n.r}
                    fill={n.fill}
                    stroke={n.stroke}
                    strokeWidth={2}
                  />
                  <circle
                    className="hit"
                    cx={n.x}
                    cy={n.y}
                    r={15}
                    fill="transparent"
                    onClick={onSelect ? () => onSelect(n.event.id) : undefined}
                  >
                    <title>{`${fmtTs(n.event, tz, true)}\n${hostName(state, n.event.hostId)}${n.event.user ? '  ·  ' + n.event.user : ''}\n${n.event.activity || n.event.indicator || ''}`}</title>
                  </circle>
                </g>
              ))}
          </svg>
          {children}
        </div>
      )}
    </>
  );
}
