// Marca a página como "embutida" antes de desenhar (evita piscar o tema escuro dentro do /_admin/).
if (new URLSearchParams(location.search).has('embutido')) document.documentElement.classList.add('embutido');
