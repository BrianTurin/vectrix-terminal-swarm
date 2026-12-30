// Salida de las terminales que no se ven. xterm trabaja casi igual para una oculta que para la visible: con 5 sesiones
// trabajando de fondo eran ~20 % de un núcleo. Se junta y se escribe una vez por segundo (medido: ~8 %).
// Sólo mientras trabaja: si espera algo tuyo, la pantalla tiene que estar al día. La prueba test/retenida.test.js.
const RETENER_MS = 1000;
const RETENER_MAX = 512 * 1024;

function crearRetenida(escribir, ms = RETENER_MS) {
  let trozos = [];
  let largo = 0;
  let timer = null;
  const tirar = () => {
    clearTimeout(timer);
    timer = null;
    trozos = [];
    largo = 0;
  };
  const soltar = () => {
    const data = trozos.join('');
    tirar();
    if (data) escribir(data);
  };
  return {
    soltar,
    tirar, // la terminal se cierra: lo que quedaba no va a ningún lado
    hay: () => trozos.length > 0,
    recibir(data, retener) {
      trozos.push(data);
      largo += data.length;
      if (!retener || largo > RETENER_MAX) return soltar();
      timer ??= setTimeout(soltar, ms);
    },
  };
}

if (typeof module !== 'undefined') module.exports = { crearRetenida, RETENER_MAX };
