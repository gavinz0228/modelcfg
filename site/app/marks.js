// Self-contained marks keep the local dashboard usable offline.
export const marks={
  pi:'<path d="M2 7h2V5h16v3h-3v9h3v-3h2v5h-2v2h-4v-2h-2V8h-4v10H8v2H4v-3h3V8H4v2H2z"/>',
  codex:'<path d="M7 4h10a5 5 0 0 1 5 5v6a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V9a5 5 0 0 1 5-5Z"/><path d="m7 9 3 3-3 3m6 0h4" stroke="var(--tile)" fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>',
  opencode:'<path fill-rule="evenodd" d="M3 2h18v20H3zM8 7v10h8V7z"/><path opacity=".4" d="M8 11h8v6H8z"/>',
  hermes:'<path d="M1 5h4l4 5h6l4-5h4l-6 8H7zm4 9h5l2 3 2-3h5l-7 8zM8 4l4-2 4 2-4 5z"/>',
  claude:Array.from({length:13},(_,i)=>'<path transform="rotate('+i*360/13+' 12 12)" d="M10.6 12 11 '+(i%3?1:2.5)+'l2.2-.4L13.4 12Z"/>').join('')+'<circle cx="12" cy="12" r="3"/>',
  copilot:'<g fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="5" width="18" height="15" rx="6"/><path d="M8 10v4m8-4v4M12 5V2M1 11v5m22-5v5"/></g>',
  qwen:'<path fill="none" stroke="currentColor" stroke-width="2.2" stroke-linejoin="round" d="m12 2 9 5v10l-9 5-9-5V7zM8 9l4-2 4 2v5l-4 2-4-2zM13 13l6 6"/>',
  openclaw:'<path d="M9 7C6 3 4 11 5 15l2 4 3 1 2 2 2-2 3-1 2-4c1-4-1-12-4-8L13 5h-2zM5 7 1 5q-2 8 5 8l1-3L6 4zM19 7l4-2q2 8-5 8l-1-3 1-6z"/><path d="m11 7-3-5m5 5 3-5" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/><g fill="var(--tile)"><circle cx="9" cy="11" r="1.3"/><circle cx="15" cy="11" r="1.3"/></g>'
};
