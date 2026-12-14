import os
os.environ["GRADIO_SSR_MODE"] = "False"
os.environ.setdefault("NUMBA_CACHE_DIR", "/tmp/numba_cache")

try:
    import spaces  # Wajib sebelum modul yang mengimpor torch (ZeroGPU HF Spaces)
    _gpu_decorator = spaces.GPU(duration=10)
except ImportError:
    def _gpu_decorator(fn):
        return fn

import gradio as gr
import uvicorn
from app.main import app as fastapi_app


@_gpu_decorator
def health_ping():
    return "VIKIE Backend Active"


with gr.Blocks() as demo:
    gr.Markdown("### VIKIE Backend API")
    btn = gr.Button("Check Status")
    out = gr.Textbox(label="Status")
    btn.click(health_ping, outputs=out)


app = gr.mount_gradio_app(fastapi_app, demo, path="/", ssr_mode=False)

if __name__ == "__main__":
    uvicorn.run(app, host="0.0.0.0", port=int(os.getenv("PORT", "7860")))
