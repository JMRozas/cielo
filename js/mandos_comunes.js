/* mandos_comunes.js · versión 1 (2026-12-18)
   Comportamiento común de los botones de las webs de «Programas científicos».
   Original: 00 Común\estilo_web\mandos_comunes.js. Cada web lleva una copia idéntica en Web\<web>\js\.
   Cargarlo como ÚLTIMO <script> de la página: asigna onclick y así sustituye cualquier manejador
   anterior de esos botones.
   - Botón con data-mando="panel": oculta o muestra el panel (.stage.sinpanel).
   - Botón con data-mando="pantalla": pantalla completa sobre .stage (lienzo y panel juntos),
     de modo que «Ocultar mandos» sigue funcionando en pantalla completa. */
(function () {
  var stage = document.querySelector(".stage");
  if (!stage) return;
  var bPanel = document.querySelector('[data-mando="panel"]');
  var bFs = document.querySelector('[data-mando="pantalla"]');
  function textoPanel() {
    if (bPanel) bPanel.textContent = stage.classList.contains("sinpanel") ? "Mostrar mandos" : "Ocultar mandos";
  }
  if (bPanel) bPanel.onclick = function () { stage.classList.toggle("sinpanel"); textoPanel(); };
  if (bFs) {
    bFs.onclick = function () {
      if (document.fullscreenElement) document.exitFullscreen(); else stage.requestFullscreen();
    };
    document.addEventListener("fullscreenchange", function () {
      bFs.textContent = document.fullscreenElement ? "Salir de pantalla completa" : "Pantalla completa";
    });
  }
  textoPanel();
})();
