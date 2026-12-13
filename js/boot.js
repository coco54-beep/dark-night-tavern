"use strict";
/* ==================== 启动 ==================== */
const skipSceneBtn = document.getElementById("btn-skip-scene");
if(skipSceneBtn) skipSceneBtn.onclick = requestSkipScene;
refreshStats();
showTitle();
