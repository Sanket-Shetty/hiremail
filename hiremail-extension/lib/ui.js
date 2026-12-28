// Small pieces of panel behaviour shared by the Email and Messages views.

let reads = 0;

function setReading(on) {
  reads = Math.max(0, reads + (on ? 1 : -1));
  const reading = reads > 0;
  document.body.classList.toggle('is-reading', reading);
  for (const label of document.querySelectorAll('[data-busy]')) {
    label.textContent = reading ? label.dataset.busy : label.dataset.idle;
  }
}

/**
 * Runs a read of the LinkedIn page while the header icon turns and the big button says so.
 * The state is kept for a moment so that a fast read is still seen to have happened.
 */
export async function whileReading(work) {
  const started = Date.now();
  setReading(true);
  try {
    return await work();
  } finally {
    setTimeout(() => setReading(false), Math.max(0, 450 - (Date.now() - started)));
  }
}

/** A short highlight, so re-reading visibly did something even when the result is the same. */
export function flash(el) {
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

export function initialsOf(name) {
  const words = (name || '').split(/\s+/).filter((word) => /^\p{L}/u.test(word));
  return words
    .slice(0, 2)
    .map((word) => word[0].toUpperCase())
    .join('');
}

/** Makes a textarea as tall as its text, so the whole draft can be read without scrolling inside it. */
export function fitToText(box) {
  box.style.height = 'auto';
  box.style.height = `${box.scrollHeight + 2}px`;
}
