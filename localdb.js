/* Static site backend: a tiny stand-in for the document store the app was written against.
 * Progress lives in this browser's localStorage under "lp:db:<path>". Nothing leaves the browser. */
(function () {
  'use strict';
  var PREFIX = 'lp:db:';
  function read(path) {
    try { var raw = localStorage.getItem(PREFIX + path); return raw === null ? null : JSON.parse(raw); } catch (e) { return null; }
  }
  function write(path, data) {
    try { localStorage.setItem(PREFIX + path, JSON.stringify(data)); return Promise.resolve(); } catch (e) { return Promise.reject(e); }
  }
  function snapshot(path, data) {
    return { exists: data !== null, id: path.split('/').pop(), data: function () { return data === null ? {} : JSON.parse(JSON.stringify(data)); } };
  }
  var db = {
    doc: function (path) {
      return {
        get: function () { return Promise.resolve(snapshot(path, read(path))); },
        set: function (data) { return write(path, data); },
        update: function (data) {
          var current = read(path);
          return current === null ? Promise.reject(new Error('missing document')) : write(path, Object.assign({}, current, data));
        },
        delete: function () { try { localStorage.removeItem(PREFIX + path); } catch (e) { /* ignore */ } return Promise.resolve(); }
      };
    },
    collection: function (path) {
      return {
        get: function () {
          var docs = [], prefix = PREFIX + path + '/';
          try {
            for (var i = 0; i < localStorage.length; i++) {
              var key = localStorage.key(i);
              if (key.indexOf(prefix) === 0 && key.slice(prefix.length).indexOf('/') < 0) docs.push(snapshot(key.slice(PREFIX.length), read(key.slice(PREFIX.length))));
            }
          } catch (e) { /* storage blocked: behave like an empty collection */ }
          return Promise.resolve({ docs: docs });
        }
      };
    }
  };
  window.LP_STATIC = true;
  window.claude = {
    use: function (name) {
      return Promise.resolve(name === 'db' ? db : { id: function () { return 'local'; }, canEdit: function () { return false; }, can: function () { return true; } });
    }
  };
})();
