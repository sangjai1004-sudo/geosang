/* 실시간 통신 — MQTT over WebSocket (공용 브로커). 실패 시 자동 폴백. */
(function (global) {
  'use strict';

  const PREFIX = 'spacecrew/v2';
  const BROKERS = [
    { url: 'wss://broker.emqx.io:8084/mqtt', name: 'EMQX' },
    { url: 'wss://broker.hivemq.com:8884/mqtt', name: 'HiveMQ' },
    { url: 'wss://test.mosquitto.org:8081/mqtt', name: 'Mosquitto' }
  ];

  function brokerList() {
    const q = new URLSearchParams(global.location.search);
    const custom = q.get('broker');
    if (custom) return [{ url: custom, name: 'custom' }];
    return BROKERS.slice();
  }

  class Net {
    constructor(room) {
      this.room = room;
      this.client = null;
      this.handlers = new Map(); // suffix -> Set(fn)
      this.status = 'idle';
      this.broker = null;
      this.seq = 0;
      this.id = Math.random().toString(36).slice(2, 9);
    }

    onStatus(fn) { this.statusHandlers = this.statusHandlers || []; this.statusHandlers.push(fn); }
    setStatus(s, extra) {
      this.status = s;
      (this.statusHandlers || []).forEach((f) => { try { f(s, extra); } catch (e) { /* ignore */ } });
    }

    topic(suffix) { return `${PREFIX}/${this.room}/${suffix}`; }

    async connect() {
      const list = brokerList();
      let lastErr = null;
      for (const b of list) {
        try {
          await this._tryConnect(b.url);
          this.broker = b.name;
          return b;
        } catch (e) {
          lastErr = e;
        }
      }
      throw lastErr || new Error('connect failed');
    }

    _tryConnect(url) {
      return new Promise((resolve, reject) => {
        let settled = false;
        let client;
        try {
          client = mqtt.connect(url, {
            clientId: 'crew_' + this.id + '_' + Math.random().toString(16).slice(2, 6),
            clean: true,
            connectTimeout: 7000,
            reconnectPeriod: 0,
            keepalive: 30,
            protocolVersion: 4
          });
        } catch (e) { reject(e); return; }

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try { client.end(true); } catch (e) {}
          reject(new Error('timeout ' + url));
        }, 8000);

        client.on('connect', () => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          this.client = client;
          client.options.reconnectPeriod = 3000;   // 연결이 끊기면 자동 재접속
          this._wire(client);
          this.setStatus('connected', { url });
          resolve(client);
        });
        client.on('error', (e) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          try { client.end(true); } catch (err) {}
          reject(e);
        });
      });
    }

    _wire(client) {
      client.on('close', () => { this.setStatus('reconnecting'); if (this.client && this.client.options) this.client.options.reconnectPeriod = 3000; });
      client.on('reconnect', () => this.setStatus('reconnecting'));
      client.on('offline', () => this.setStatus('offline'));
      client.on('message', (topic, payload) => {
        const suffix = topic.slice(this.topic('').length);
        let data = null;
        try { data = payload && payload.length ? JSON.parse(payload.toString()) : null; } catch (e) { return; }
        // 와일드카드 채널 처리: pres/<id>, p/<id>
        const wild = suffix.startsWith('pres/') ? 'pres/+' : (suffix.startsWith('p/') ? 'p/+' : null);
        const set = this.handlers.get(suffix);
        if (set) set.forEach((fn) => { try { fn(data, topic); } catch (e) { console.error(e); } });
        if (wild) {
          const wset = this.handlers.get(wild);
          if (wset) wset.forEach((fn) => { try { fn(data, suffix); } catch (e) { console.error(e); } });
        }

      });
      this.subscribe('lob');
      this.subscribe('g');
      this.subscribe('ev');
      this.subscribe('pres/+');
      this.subscribe('p/+');
      // 재접속 시 재구독
      client.on('connect', () => {
        this.subscribe('lob'); this.subscribe('g'); this.subscribe('ev');
        this.subscribe('pres/+'); this.subscribe('p/+');
      });
    }

    subscribe(suffix) {
      if (!this.client) return;
      this.client.subscribe(this.topic(suffix), { qos: suffix.startsWith('p/') ? 0 : 1 });
    }

    on(suffix, fn) {
      if (!this.handlers.has(suffix)) this.handlers.set(suffix, new Set());
      this.handlers.get(suffix).add(fn);
      return () => this.handlers.get(suffix).delete(fn);
    }

    publish(suffix, obj, opts) {
      if (!this.client) return false;
      const o = Object.assign({ qos: 0, retain: false }, opts || {});
      const payload = obj === null ? '' : JSON.stringify(obj);
      this.client.publish(this.topic(suffix), payload, { qos: o.qos, retain: o.retain });
      return true;
    }

    end() {
      if (this.client) { try { this.client.end(true); } catch (e) {} }
      this.client = null;
    }
  }

  global.Net = Net;
})(window);
