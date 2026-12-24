'use strict';

const { LOOKS } = require('./validation');

// What a client may send, event by event. Everything that arrives over a socket is
// read here first, so the handlers only ever see values of the right type and size.
// An event that isn't in this list can't be registered.

const text = (min, max) => (v) => typeof v === 'string' && v.length >= min && v.length <= max;
const whole = (min, max) => (v) => Number.isInteger(v) && v >= min && v <= max;
const oneOf =
  (...values) =>
  (v) =>
    values.includes(v);
const optional = (check) => (v) => v === undefined || check(v);

// Names every object already has, such as "constructor", are never real ids.
const id = (max) => (v) => text(1, max)(v) && !(v in {});

const code = text(0, 20);
const name = text(0, 500); // shortened to fit later
const username = text(0, 100);
const password = text(0, 1000);
const token = text(1, 200);
const tiers = (v) => Array.isArray(v) && v.length <= 10 && v.every(text(1, 20));

const NO_GAME = { reason: 'No game with that code', badCode: true };
const EXPIRED = { reason: 'Session expired, please sign in again' };
const INVALID = { reason: 'That didn’t work. Reload the page and try again.' };
const WIN_SCORE = {
  reason:
    'Target score must be a whole number 1-20, and can only be changed before the match starts.'
};

// fields: each one with its check. refusal: what the sender is told when one fails.
const MESSAGES = {
  'super:login': { fields: { username, password }, refusal: ['superAuthError', INVALID] },
  'super:resume': { fields: { token }, refusal: ['superAuthError', EXPIRED] },
  'super:logout': {},
  'super:createAdmin': { fields: { username, password }, refusal: ['superError', INVALID] },
  'super:removeAdmin': { fields: { username }, refusal: ['superError', INVALID] },
  'super:resetPassword': { fields: { username, password }, refusal: ['superError', INVALID] },
  'super:refresh': {},

  'admin:login': { fields: { username, password }, refusal: ['adminAuthError', INVALID] },
  'admin:resume': { fields: { token }, refusal: ['adminAuthError', EXPIRED] },
  'admin:logout': {},
  'admin:changePassword': {
    fields: { current: password, next: password },
    refusal: ['hostError', INVALID]
  },

  'host:drawTeams': {},
  'host:start': {},
  'host:next': {},
  'host:reveal': {},
  'host:reset': {},
  'host:resetHistory': {},
  'host:endMatch': {},
  'host:rerollNames': {},
  'host:closeRoom': {},
  'host:setStack': { fields: { stackId: id(100) }, refusal: ['hostError', INVALID] },
  'host:setTimer': { fields: { seconds: whole(0, 600) }, refusal: ['hostError', INVALID] },
  'host:setPickFirst': { fields: { on: oneOf(true, false) }, refusal: ['hostError', INVALID] },
  'host:setPickSeconds': { fields: { seconds: whole(20, 120) }, refusal: ['hostError', INVALID] },
  'host:startDiscussion': { fields: { question: whole(0, 1e6) }, refusal: ['hostError', INVALID] },
  'host:setLook': { fields: { look: oneOf(...LOOKS) }, refusal: ['hostError', INVALID] },
  'host:setWinScore': { fields: { score: whole(1, 20) }, refusal: ['hostError', WIN_SCORE] },
  'host:setDifficulty': { fields: { tiers }, refusal: ['hostError', INVALID] },
  'host:setName': { fields: { team: oneOf('A', 'B'), name }, refusal: ['hostError', INVALID] },

  'player:join': {
    fields: { playerId: id(100), name, code, password: optional(password) },
    refusal: ['joinError', INVALID],
    refusals: { code: ['joinError', NO_GAME] }
  },
  'player:leave': {},
  'player:finishLeaving': { fields: { playerId: id(100), code } },
  'player:pick': { fields: { answer: whole(0, 3), question: whole(0, 1e6) } },
  'team:vote': { fields: { answer: whole(0, 3), question: optional(whole(0, 1e6)) } },

  'spectator:join': {
    fields: { code, password: optional(password) },
    refusal: ['spectateError', INVALID],
    refusals: { code: ['spectateError', NO_GAME] }
  }
};

// Returns { data } with the listed fields only, or { refusal } if one is wrong
// (undefined when the sender isn't told). Never throws, whatever `payload` is.
function read(event, payload) {
  const { fields = {}, refusal, refusals = {} } = MESSAGES[event];
  const given = payload !== null && typeof payload === 'object' ? payload : {};
  const data = {};
  for (const [field, check] of Object.entries(fields)) {
    const value = Object.hasOwn(given, field) ? given[field] : undefined;
    if (!check(value)) return { refusal: refusals[field] || refusal };
    data[field] = value;
  }
  return { data };
}

module.exports = { MESSAGES, read };
