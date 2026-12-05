export function renderControlState({ mode, state }) {
  document.getElementById('mode').textContent = mode;
  document.getElementById('state').textContent = state;
}
