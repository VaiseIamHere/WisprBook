"""Flask application factory for the WisprBook Python backend."""

import os
from pathlib import Path

from dotenv import load_dotenv
from flask import Flask, jsonify, send_from_directory
from flask_cors import CORS


def create_app(test_config=None):
    """Create and configure the Flask application."""
    load_dotenv()

    public_dir = Path(__file__).resolve().parents[2] / "public"
    app = Flask(__name__, static_folder=str(public_dir), static_url_path="")
    app.config.from_mapping(
        MAX_CONTENT_LENGTH=25 * 1024 * 1024,
        JSON_SORT_KEYS=False,
    )
    if test_config:
        app.config.update(test_config)

    configured_origins = os.getenv(
        "CORS_ORIGINS",
        "http://localhost:3000,http://127.0.0.1:3000,http://localhost:5000,http://127.0.0.1:5000",
    )
    origins = [o.strip() for o in configured_origins.split(",") if o.strip()]
    CORS(app, resources={r"/api/*": {"origins": origins}})

    # ── Register blueprints ──────────────────────────────────────────────────
    from app.routes.voice import voice_bp
    from app.routes.confirm import confirm_bp
    from app.routes.accounts import accounts_bp
    from app.routes.ledger import ledger_bp
    from app.routes.interpret import interpret_bp
    from app.routes.conversation import conversation_bp

    for bp in (voice_bp, confirm_bp, accounts_bp, ledger_bp, interpret_bp, conversation_bp):
        app.register_blueprint(bp)

    @app.get("/")
    def frontend():
        return send_from_directory(public_dir, "index.html")

    # ── Health check ─────────────────────────────────────────────────────────
    @app.get("/api/health")
    def health():
        return jsonify({"success": True, "status": "ok", "service": "wisprbook-python"})

    @app.errorhandler(413)
    def request_too_large(_error):
        return jsonify({"error": "Request body is too large"}), 413

    return app
