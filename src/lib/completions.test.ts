import assert from 'node:assert/strict'
import fs from 'node:fs'
import test from 'node:test'
import {completionScript} from './completions.js'

test('the flag inventory is exactly what parseArgs accepts', () => {
  // I extract the inventory from the parser source itself, so this test
  // fails the day a flag lands in args.ts without landing here too
  const source = fs.readFileSync(new URL('./args.ts', import.meta.url), 'utf8')
  const accepted = new Set([...source.matchAll(/'(--[a-z0-9][a-z0-9-]*)'/g)].map(match => match[1]!))
  assert.ok(accepted.size > 30, 'the extraction must find the real parser surface')
  for (const shell of ['bash', 'zsh', 'fish'] as const) {
    const script = completionScript(shell)!
    for (const flag of accepted) {
      // fish spells long options without the dashes (-l lang), the rest keep them
      const offered = shell === 'fish' ? `-l ${flag.slice(2)}` : flag
      assert.ok(script.includes(offered), `${shell} completion must offer ${flag}`)
    }
  }
})

test('bash: registers the function and completes subcommands first', () => {
  const script = completionScript('bash')!
  assert.match(script, /complete -F _herlink herlink/)
  assert.match(script, /compgen -W "retry search doctor engine backup update completions watch"/)
  assert.match(script, /compgen -W "bash zsh fish"/)
  assert.match(script, /compgen -W "status update"/)
})

test('zsh: declares the compdef and completes shells after completions', () => {
  const script = completionScript('zsh')!
  assert.ok(script.startsWith('#compdef herlink'))
  assert.match(script, /compadd -- bash zsh fish/)
  assert.match(script, /compadd -- status update/)
  assert.match(script, /--aria2c/)
})

test('fish: value flags require a parameter, switches do not', () => {
  const script = completionScript('fish')!
  assert.match(script, /complete -c herlink -l lang -r/)
  assert.match(script, /complete -c herlink -l best\n/)
  assert.match(script, /complete -c herlink -s o -r/)
  assert.match(script, /__fish_use_subcommand/)
})

test('an unknown shell gets no script', () => {
  assert.equal(completionScript('powershell'), undefined)
  assert.equal(completionScript(''), undefined)
})
