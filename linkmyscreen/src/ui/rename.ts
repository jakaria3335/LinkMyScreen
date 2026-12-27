// SPDX-FileCopyrightText: 2026 Jakaria
// SPDX-License-Identifier: AGPL-3.0-only
/** Turns one row of a saved list into a small form for typing your own name for that computer. */
export function renameRow(li: HTMLLIElement, current: string, original: string, done: (name: string | null) => void) {
  const form = document.createElement('form'), box = document.createElement('input'), ok = document.createElement('button'), no = document.createElement('button');
  form.className = 'rename';
  box.value = current; box.placeholder = original; box.maxLength = 40; box.autocomplete = 'off'; box.setAttribute('aria-label', `Your name for ${original}`);
  ok.className = 'btn small primary'; ok.textContent = 'Save';
  no.type = 'button'; no.className = 'btn small'; no.textContent = 'Cancel';
  form.addEventListener('submit', (e) => { e.preventDefault(); e.stopPropagation(); done(box.value.trim()); });
  no.addEventListener('click', () => done(null));
  box.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); });
  form.append(box, ok, no); li.replaceChildren(form); box.focus(); box.select();
}
