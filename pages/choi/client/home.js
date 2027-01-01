const TEXT = __DATA__;

const lang = new URLSearchParams(location.search).get('lang') == 'en' ? 'en' : 'vi';
document.documentElement.lang = lang;
for (const el of document.querySelectorAll('[data-t]')) el.textContent = TEXT[lang][el.dataset.t];
document.title = document.querySelector('h1').textContent;
