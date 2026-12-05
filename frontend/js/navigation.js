export function bindViews() {
  const tabs = [...document.querySelectorAll('[role="tab"]')];

  function show(view, focus = false) {
    const selected = tabs.find(tab => tab.id === `tab-${view}`);
    if (!selected) return;
    for (const tab of tabs) {
      const current = tab === selected;
      tab.setAttribute('aria-selected', String(current));
      tab.tabIndex = current ? 0 : -1;
      document.getElementById(tab.getAttribute('aria-controls')).hidden = !current;
    }
    if (focus) selected.focus();
  }

  tabs.forEach((tab, index) => {
    tab.addEventListener('click', () => show(tab.id.slice(4)));
    tab.addEventListener('keydown', event => {
      const direction = {ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1}[event.key];
      let next;
      if (direction) next = (index + direction + tabs.length) % tabs.length;
      else if (event.key === 'Home') next = 0;
      else if (event.key === 'End') next = tabs.length - 1;
      else return;
      event.preventDefault();
      show(tabs[next].id.slice(4), true);
    });
  });
  document.querySelectorAll('[data-view]').forEach(button => {
    button.addEventListener('click', () => show(button.dataset.view, true));
  });

  return {
    show,
    isActive: view => document.getElementById(`tab-${view}`).getAttribute('aria-selected') === 'true',
  };
}
