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

const examples = document.querySelector('#examples');
const exampleButtons = [...examples.querySelectorAll('button')];
const file = document.querySelector('#file');
const lines = document.querySelector('#lines');
const preview = document.querySelector('#example-command');
const samples = [
  [file.textContent,[...lines.children].map(el=>el.textContent),preview.textContent],
  ['~/.pi/agent/settings.json',[
    '- "defaultProvider": "openai",','- "defaultModel": "gpt-5"',
    '+ "defaultProvider": "ollama",','+ "defaultModel": "qwen3:32b"'
  ],'$ modelcfg diff pi ollama/qwen3:32b'],
  ['~/.config/opencode/opencode.json',[
    '- "model": "openai/gpt-5"','+ "model": "ollama/qwen3:32b"'
  ],'$ modelcfg diff opencode ollama/qwen3:32b'],
];
exampleButtons.forEach((el,i)=>el.addEventListener('click',()=>{
  exampleButtons.forEach(b=>b.setAttribute('aria-pressed',String(b===el)));
  const [path,edits,cmd] = samples[i];
  file.textContent=path;
  preview.textContent=cmd;
  lines.replaceChildren(...edits.map(text=>{
    const span=document.createElement('span');
    if(text.startsWith("+"))span.className="added";
    span.textContent=text;
    return span;
  }));
}));
examples.hidden=false;
