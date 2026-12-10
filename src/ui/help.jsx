// 填写说明收进“?”（SPEC 第 10 节 2026-12-07）：鼠标移上去、键盘聚焦或点一下才显示。
// 说明只讲这一格怎么填；会导致用错的要点不能删，只是收起来。
import { useState } from 'preact/hooks';

export function Help({ children, label = '说明' }) {
  const [open, setOpen] = useState(false);
  return <span class={'help' + (open ? ' open' : '')}>
    <button type="button" class="help-q" aria-label={label} aria-expanded={open}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(!open); }}
      onBlur={() => setOpen(false)}>?</button>
    <span class="help-tip" role="tooltip">{children}</span>
  </span>;
}

/** 一行设置：左边名称（带“?”），右边控件 */
export function Field({ label, help, children, wide = false }) {
  return <div class={'field' + (wide ? ' wide' : '')}>
    <span class="field-label">{label}{help && <Help>{help}</Help>}</span>
    <span class="field-control">{children}</span>
  </div>;
}
