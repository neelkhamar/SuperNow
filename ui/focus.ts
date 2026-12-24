import type { MouseEvent } from 'react';

/**
 * For onMouseDown: a mouse click on a button works, but leaves the keyboard
 * focus where it is, such as in the search box. The Tab key still reaches it.
 */
export function keepFocus(event: MouseEvent): void {
  if (event.target instanceof Element && event.target.closest('button')) event.preventDefault();
}
