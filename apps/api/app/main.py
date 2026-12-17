from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from sqlalchemy import text

from . import auth, boards, invitations

app = FastAPI(title="Доски", docs_url="/api/docs", redoc_url=None, openapi_url="/api/openapi.json")


@app.middleware("http")
async def protect_api(request: Request, call_next):
    origin = request.headers.get("origin")
    cross_site = request.headers.get("sec-fetch-site") == "cross-site"
    if request.method not in {"GET", "HEAD", "OPTIONS"} and (
        cross_site or (origin is not None and origin != auth.APP_ORIGIN)
    ):
        return JSONResponse({"detail": "Запрос отправлен с другого сайта."}, status_code=403)
    response = await call_next(request)
    response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    return response


@app.exception_handler(RequestValidationError)
async def invalid_request(_request: Request, _exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        {"detail": "Проверьте заполнение полей и попробуйте ещё раз."},
        status_code=422,
    )


@app.get("/api/health")
def health(db: auth.Db) -> dict[str, str]:
    db.execute(text("SELECT 1"))
    return {"status": "ok"}


for router in (auth.router, boards.router, invitations.router):
    app.include_router(router, prefix="/api")
