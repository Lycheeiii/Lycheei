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

export { $, toast, showError };
