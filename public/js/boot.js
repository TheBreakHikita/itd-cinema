(function () {
    'use strict';
    try {
        if (localStorage.getItem('sync_cinema_nickname')) {
            document.documentElement.classList.add('has-saved-nick');
        }
    } catch {
        // localStorage may be unavailable in private mode
    }
})();
