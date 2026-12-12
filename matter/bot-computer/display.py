"""Report a private X display and two loopback WebSocket endpoints to Matter on stdout.

Matter owns stdin. EOF, including a server crash, tears down the desktop helpers.
"""

import contextlib
import json
import os
from pathlib import Path
import secrets
import select
import signal
import socket
import struct
import subprocess
import sys
import tempfile
import time


@contextlib.contextmanager
def child(args, **options):
    proc = subprocess.Popen(args, start_new_session=True, stdout=subprocess.DEVNULL,
                            stderr=subprocess.DEVNULL, **options)
    try:
        yield proc
    finally:
        # websockify forks a handler for each connection.
        with contextlib.suppress(ProcessLookupError):
            os.killpg(proc.pid, signal.SIGTERM)
        try:
            proc.wait(timeout=3)
        except subprocess.TimeoutExpired:
            with contextlib.suppress(ProcessLookupError):
                os.killpg(proc.pid, signal.SIGKILL)
            proc.wait()


def field(value):
    return struct.pack(">H", len(value)) + value


def display(root, stack):
    cookie = root / "authority"
    # FamilyWild and an empty display number also match Xvfb's atomically chosen display.
    cookie.write_bytes(b"\xff\xff" + field(b"") + field(b"") +
                       field(b"MIT-MAGIC-COOKIE-1") + field(secrets.token_bytes(16)))
    read_fd, write_fd = os.pipe()
    try:
        server = stack.enter_context(child([
            "/usr/bin/Xvfb", "-displayfd", str(write_fd), "-auth", str(cookie), "-nolisten", "tcp",
            "-screen", "0", "1280x800x24", "-noreset",
        ], pass_fds=(write_fd,)))
    finally:
        os.close(write_fd)
    with os.fdopen(read_fd) as ready:
        if not select.select([ready], [], [], 10)[0]:
            raise RuntimeError("The virtual display did not start.")
        number = ready.readline().strip()
        if not number.isdecimal():
            raise RuntimeError("The virtual display exited.")
    return server, {**os.environ, "DISPLAY": ":" + number, "XAUTHORITY": str(cookie)}


def main():
    os.umask(0o077)
    with tempfile.TemporaryDirectory(prefix="matter-display-") as folder, contextlib.ExitStack() as stack:
        root = Path(folder)
        server, env = display(root, stack)
        workspace = len(sys.argv) == 3 and sys.argv[1] == "--apps"
        if workspace:
            import apps
            desktop = apps.command(Path(sys.argv[2]), root, env)
        elif len(sys.argv) == 1:
            desktop = ["/usr/bin/openbox", "--sm-disable"]
        else:
            raise RuntimeError("Unknown display type.")
        children = [server, stack.enter_context(child(desktop, env=env, stdin=subprocess.DEVNULL))]
        targets = []
        urls = {}
        with socket.socket() as listener:
            listener.bind(("127.0.0.1", 0))
            listener.listen()
            for mode in ["watch", "control"]:
                path = root / mode
                # View-only is enforced by the VNC server, even with a modified viewer.
                # x11vnc 0.9.17 can still bind TCP6 with -no6 unless its port is zero too.
                args = ["/usr/bin/x11vnc", "-display", env["DISPLAY"], "-auth", env["XAUTHORITY"],
                        "-unixsock", str(path), "-rfbport", "0", "-rfbportv6", "0", "-no6",
                        "-forever", "-shared", "-noremote", "-nosel", "-nopw"]
                if mode == "watch":
                    args.append("-viewonly")
                children.append(stack.enter_context(child(args, env=env)))
                token = secrets.token_urlsafe(32)
                targets.append(f"{token}: unix_socket:{path}\n")
                urls[mode] = f"ws://127.0.0.1:{listener.getsockname()[1]}/?token={token}"
            source = root / "targets"
            source.write_text("".join(targets))
            children.append(stack.enter_context(child([
                "/usr/bin/websockify", "--inetd", "--token-plugin", "ReadOnlyTokenFile",
                "--token-source", str(source),
            ], stdin=listener)))
            end = time.monotonic() + 10
            while True:
                if any(p.poll() is not None for p in children) or time.monotonic() > end:
                    raise RuntimeError("The desktop server did not start.")
                if all((root / mode).is_socket() for mode in urls):
                    if not workspace or subprocess.run(
                        ["/usr/bin/xdotool", "search", "--onlyvisible", "--class", "Thunar"],
                        env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                        timeout=1,
                    ).returncode == 0:
                        break
                time.sleep(0.03)
            print(json.dumps(dict(display=env["DISPLAY"], authority=env["XAUTHORITY"],
                                  workspace=workspace, **urls)), flush=True)
            while not select.select([sys.stdin], [], [], 1)[0]:
                if any(p.poll() is not None for p in children):
                    raise RuntimeError("A desktop helper exited.")


if __name__ == "__main__":
    main()
