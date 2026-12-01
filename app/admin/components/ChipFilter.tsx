'use client';

// A collapsible chip filter: a button shows the label (and the active choice)
// and toggles the chip row open/closed. Hidden by default so long category lists
// don't take up the screen; click to reveal, click again to hide.
import { useState } from 'react';

export default function ChipFilter({ items, value, onChange, label = 'Categories' }: {
  items: { v: string; label: string }[];
  value: string;
  onChange: (v: string) => void;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const sel = items.find(i => i.v === value);
  const active = !!value && value !== 'All' && value !== 'ALL';
  return (
    <div style={{ marginBottom: 14 }}>
      <button className="ops-btn" onClick={() => setOpen(o => !o)}>
        {label}{active && sel ? `: ${sel.label}` : ''} <span style={{ color: 'var(--ink-3)' }}>{open ? '▴' : '▾'}</span>
      </button>
      {open && <div className="ops-chips" style={{ marginTop: 8, marginBottom: 0 }}>
        {items.map(i => <span key={i.v} className={`ops-chip${value === i.v ? ' on' : ''}`} onClick={() => onChange(i.v)}>{i.label}</span>)}
      </div>}
    </div>
  );
}
