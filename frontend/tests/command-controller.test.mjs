import test from 'node:test';
import assert from 'node:assert/strict';
import { createCommandController } from '../js/command-controller.js';

const proposal = {
  valido: true,
  codigo: '5',
  transcripcion: 'Sube las horquillas.',
  duracion_ms: 725,
};

function setup(t) {
  t.mock.timers.enable({apis: ['setTimeout', 'Date']});
  const changes = [];
  const command = createCommandController({
    proposalTtlMs: 20000,
    onChange: (state, message) => changes.push({state, message}),
  });
  return {command, changes};
}

test('requires explicit arming and consumes a proposal once', t => {
  const {command, changes} = setup(t);
  assert.equal(command.offer(proposal), true);
  assert.equal(command.confirm(), false);
  command.arm();
  assert.equal(command.confirm(), true);
  assert.equal(command.confirm(), false);
  assert.equal(command.offer(proposal), false);
  assert.equal(command.snapshot().movement.codigo, '5');
  t.mock.timers.tick(725);
  assert.equal(command.snapshot().movement, undefined);
  assert.match(changes.at(-1).message, /DETENER/);
  assert.equal(command.confirm(), false);
});

test('expired or cancelled proposals are never applied', t => {
  const {command} = setup(t);
  command.arm();
  command.offer(proposal);
  t.mock.timers.tick(20000);
  assert.equal(command.confirm(), false);
  command.offer(proposal);
  command.invalidate('Cancelada');
  assert.equal(command.confirm(), false);
  assert.equal(command.offer({...proposal, duracion_ms: 1001}), false);
});

test('STOP cancels an active pulse and disarms immediately', t => {
  const {command, changes} = setup(t);
  command.arm();
  command.offer(proposal);
  command.confirm();
  command.stop();
  assert.deepEqual(command.snapshot(), {armed:false, proposal:undefined, movement:undefined, stopping:false});
  const count = changes.length;
  t.mock.timers.tick(1000);
  assert.equal(changes.length, count);
  assert.equal(command.confirm(), false);
});

test('a STOP proposal disarms without creating a pulse', t => {
  const {command} = setup(t);
  command.arm();
  command.offer({...proposal, codigo: '9', transcripcion: 'Detente.'});
  assert.equal(command.confirm(), true);
  assert.equal(command.snapshot().armed, false);
  assert.equal(command.snapshot().movement, undefined);
});

test('remote STOP bypasses AI and waits behind the in-flight movement', async t => {
  const {command} = setup(t);
  const moving = Promise.withResolvers();
  const sent = [];
  const move = {id: 5, code:'5', name:'SUBIR_HORQUILLAS'};
  const stop = {id: 9, code:'9', name:'DETENER'};
  command.setRemote({
    ready: () => true,
    find: code => code === '5' ? move : undefined,
    stopCommand: () => stop,
    send: item => {
      sent.push(item.id);
      return item === move ? moving.promise : Promise.resolve();
    },
  });
  command.arm();
  assert.equal(command.offer({...proposal, codigo:'99'}), false);
  assert.equal(command.offer(proposal), true);
  assert.equal(command.confirm(), true);
  const pendingStop = command.stop('DETENER', {forceRemote:true});
  assert.equal(command.arm(), false);
  assert.equal(command.confirm(), false);
  assert.deepEqual(sent, [5]);
  moving.resolve();
  await pendingStop;
  t.mock.timers.tick(1000);
  assert.deepEqual(sent, [5, 9]);
  assert.equal(command.snapshot().armed, false);
});

test('the remote pulse timer begins after the API acknowledges movement', async t => {
  const {command} = setup(t);
  const moving = Promise.withResolvers();
  const sent = [];
  const move = {id: 5, code:'5', name:'SUBIR_HORQUILLAS'};
  const stop = {id: 9, code:'9', name:'DETENER'};
  command.setRemote({
    ready: () => true,
    find: () => move,
    stopCommand: () => stop,
    send: item => {
      sent.push(item.id);
      return item === move ? moving.promise : Promise.resolve();
    },
  });
  command.arm();
  command.offer(proposal);
  command.confirm();
  t.mock.timers.tick(1000);
  assert.deepEqual(sent,[5]);
  moving.resolve();
  await moving.promise;
  t.mock.timers.tick(725);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(sent,[5,9]);
});
