const commands = [
  'npm i -g modelcfg',
  'brew install gavinz0228/modelcfg/modelcfg',
  'scoop bucket add modelcfg https://github.com/gavinz0228/scoop-modelcfg\nscoop install modelcfg',
];
const methods = document.querySelector('#methods');
const buttons = [...methods.querySelectorAll('button')];
const command = document.querySelector('#command');
const copy = document.querySelector('#copy');
const feedback = document.querySelector('[role=status]');
function select(index) {
  buttons.forEach((button, i) => button.setAttribute('aria-pressed', String(i === index)));
  command.textContent = commands[index];
  feedback.textContent = '';
}
buttons.forEach((button, i) => button.addEventListener('click', () => select(i)));
const platform = navigator.userAgentData?.platform || navigator.platform;
select(/^Win/.test(platform) ? 2 : /^Mac/.test(platform) && !navigator.maxTouchPoints ? 1 : 0);
methods.hidden = copy.hidden = false;
copy.addEventListener('click', async () => {
  const value = command.textContent;
  try {
    await navigator.clipboard.writeText(value);
    if (command.textContent === value) feedback.textContent = 'Copied!';
  } catch {
    const range = document.createRange();
    range.selectNodeContents(command);
    const selection = window.getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    feedback.textContent = 'Select and copy manually.';
  }
});
