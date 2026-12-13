/* Playbook content is no longer in the page: it is sent by the server only to a
 * signed-in member (/api/inventory?view=playbook). The page shows its sign-in
 * screen until the content has arrived. */
(function () {
  function $(id) { return document.getElementById(id); }
  function gate(msg) {
    var g = $('auth-gate'); if (g) g.classList.remove('hidden');
    document.body.classList.add('locked');
    var b = $('auth-btn'); if (b) { b.disabled = false; b.textContent = 'Sign In to Continue →'; }
    var e = $('auth-error'); if (e) { if (msg) { e.textContent = msg; e.style.display = 'block'; } else e.style.display = 'none'; }
  }
  window.SoulPlaybook = {
    open: function (id) {
      var token = window.SoulAuth ? SoulAuth.token() : '';
      if (!token) { gate(); return Promise.resolve(false); }
      var b = $('auth-btn'); if (b) { b.disabled = true; b.textContent = 'Opening…'; }
      return fetch('/api/inventory?view=playbook&id=' + encodeURIComponent(id), { headers: { Authorization: 'Bearer ' + token }, cache: 'no-store' })
        .then(function (r) {
          if (r.status === 401) { SoulAuth.signOut(); gate('Your sign-in has expired. Please sign in again.'); return false; }
          if (!r.ok) { gate('Could not open the playbook. Please try again.'); return false; }
          return r.text().then(function (html) {
            $('pbContent').outerHTML = html;
            $('auth-gate').classList.add('hidden');
            document.body.classList.remove('locked');
            var pw = $('auth-pw'); if (pw) pw.value = '';
            return true;
          });
        })
        .catch(function () { gate('Network error. Please try again.'); return false; });
    },
  };
})();
