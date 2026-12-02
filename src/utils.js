// ============ 基础 UI 工具（元素/提示/错误弹窗） ============
const $ = id => document.getElementById(id);

function toast(msg) {
  const t = $("toast"); t.textContent = msg; t.classList.add("show");
  setTimeout(() => t.classList.remove("show"), 2200);
}
function showError(title, detail) {
  $("err-title").textContent = title;
  $("err-detail").textContent = detail || "(无详细信息)";
  $("err-modal").classList.add("show");
}
$("err-close").onclick = () => $("err-modal").classList.remove("show");
$("err-copy").onclick = () => {
  const text = $("err-title").textContent + "\n" + $("err-detail").textContent;
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).then(() => toast("已复制"), () => toast("复制失败，请手动选择文本"));
  } else toast("当前环境不支持复制，请手动选择文本");
};

// 通用确认弹窗：返回 Promise<boolean>，确认=true，取消/点遮罩=false
let confirmResolve = null;
function confirmAction(title, msg, okText) {
  return new Promise(resolve => {
    confirmResolve = resolve;
    $("confirm-title").textContent = title || "确认操作";
    $("confirm-msg").textContent = msg || "";
    $("confirm-ok").textContent = okText || "确认";
    $("confirm-modal").classList.add("show");
  });
}
function closeConfirm(result) {
  const r = confirmResolve; confirmResolve = null;
  $("confirm-modal").classList.remove("show");
  if (r) r(!!result);
}
$("confirm-ok").onclick = () => closeConfirm(true);
$("confirm-cancel").onclick = () => closeConfirm(false);
$("confirm-modal").addEventListener("click", e => { if (e.target === $("confirm-modal")) closeConfirm(false); });

export { $, toast, showError, confirmAction };
