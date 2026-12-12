"""Launch the optional offline workspace. Only Documents survives a stopped display."""

import os
from pathlib import Path
import re
import subprocess
import time

HOME = Path("/home/matter")
APPS = {
    "files": ("f", "thunar /home/matter/Documents", "thunar"),
    "editor": ("e", "mousepad", "org.xfce.mousepad"),
    "calculator": ("c", "galculator", "galculator"),
    "terminal": ("t", "xfce4-terminal --disable-server", "xfce4-terminal"),
    "writer": ("w", "libreoffice --writer --norestore", "libreoffice-writer"),
    "spreadsheet": ("s", "libreoffice --calc --norestore", "libreoffice-calc"),
}


def command(documents, root, env):
    if os.geteuid() == 0 or not documents.is_absolute() or documents.is_symlink():
        raise RuntimeError("An unprivileged, dedicated Documents folder is required.")
    documents.mkdir(mode=0o700, exist_ok=True, parents=True)
    display = env["DISPLAY"]
    x_socket = "/tmp/.X11-unix/X" + display.removeprefix(":")
    (root / "passwd").write_text(f"matter:x:{os.getuid()}:{os.getgid()}:Matter:{HOME}:/bin/sh\n")
    (root / "group").write_text(f"matter:x:{os.getgid()}:\n")
    # No host home, bus, network, extra display sockets or inherited provider environment.
    args = [
        "/usr/bin/bwrap", "--unshare-all", "--unshare-user", "--disable-userns", "--die-with-parent", "--new-session",
        "--clearenv", "--cap-drop", "ALL", "--hostname", "matter",
        "--symlink", "usr/bin", "/bin",
        "--symlink", "usr/sbin", "/sbin", "--symlink", "usr/lib", "/lib",
        "--symlink", "usr/lib64", "/lib64", "--proc", "/proc", "--dev", "/dev",
        "--tmpfs", "/tmp", "--tmpfs", "/run", "--tmpfs", "/home", "--dir", str(HOME),
        "--perms", "0700", "--dir", "/run/user", "--dir", "/var", "--symlink", "/tmp", "/var/tmp",
        "--ro-bind", x_socket, x_socket, "--ro-bind", env["XAUTHORITY"], "/run/authority",
        "--ro-bind", str(root / "passwd"), "/etc/passwd", "--ro-bind", str(root / "group"), "/etc/group",
        "--ro-bind", str(Path(__file__).resolve()), "/run/apps.py",
        "--bind", str(documents), str(HOME / "Documents"), "--chdir", str(HOME / "Documents"),
    ]
    for name in ("bin", "lib", "lib64", "libexec", "share", "sbin"):
        path = "/usr/" + name
        if Path(path).exists():
            args.extend(["--ro-bind", path, path])
    for name in ("fonts", "gtk-3.0", "ld.so.cache", "alternatives", "xdg/openbox", "libreoffice"):
        path = "/etc/" + name
        if Path(path).exists():
            args.extend(["--ro-bind", path, path])
    for key, value in {
        "HOME": str(HOME), "PATH": "/usr/bin:/bin", "USER": "matter", "LOGNAME": "matter",
        "DISPLAY": display, "XAUTHORITY": "/run/authority", "LANG": "C.UTF-8", "SHELL": "/bin/sh",
        "XDG_RUNTIME_DIR": "/run/user", "XDG_DATA_DIRS": "/usr/share", "GDK_BACKEND": "x11",
        "NO_AT_BRIDGE": "1", "QT_QPA_PLATFORM": "xcb",
    }.items():
        args.extend(["--setenv", key, value])
    return args + ["/usr/bin/dbus-run-session", "--", "/usr/bin/python3", "-I", "/run/apps.py"]


def guest():
    # This code runs only inside the new namespaces, with a fresh configuration at each launch.
    import xml.etree.ElementTree as xml
    if Path(__file__) != Path("/run/apps.py") or Path.home() != HOME:
        raise RuntimeError("The workspace must be launched by the display supervisor.")
    (HOME / ".config").mkdir()
    (HOME / ".config/user-dirs.dirs").write_text('XDG_DOCUMENTS_DIR="$HOME/Documents"\n')
    (HOME / ".config/mimeapps.list").write_text(
        "[Default Applications]\n"
        "text/plain=org.xfce.mousepad.desktop;\n"
        "text/markdown=org.xfce.mousepad.desktop;\n"
        "text/csv=libreoffice-calc.desktop;\n"
    )
    # A new desktop has no previous onboarding state. Keep the first document in focus.
    bootstrap = Path("/usr/bin/libreoffice").resolve().with_name("bootstraprc")
    version = re.search(r"^ProductKey=LibreOffice (\d+\.\d+)", bootstrap.read_text(), re.M) if bootstrap.is_file() else None
    if version:
        profile = HOME / ".config/libreoffice/4/user"
        profile.mkdir(parents=True)
        (profile / "registrymodifications.xcu").write_text(
            '<oor:items xmlns:oor="http://openoffice.org/2001/registry">'
            '<item oor:path="/org.openoffice.Setup/Product">'
            f'<prop oor:name="ooSetupLastVersion" oor:op="fuse"><value>{version[1]}</value></prop>'
            '</item><item oor:path="/org.openoffice.Office.Common/Misc">'
            '<prop oor:name="FirstRun" oor:op="fuse"><value>false</value></prop>'
            '<prop oor:name="ShowTipOfTheDay" oor:op="fuse"><value>false</value></prop>'
            '</item></oor:items>\n'
        )
    (HOME / ".config/gtk-3.0").mkdir()
    (HOME / ".config/gtk-3.0/settings.ini").write_text(
        "[Settings]\ngtk-theme-name=Adwaita\ngtk-icon-theme-name=Adwaita\ngtk-font-name=Sans 11\n"
        "gtk-enable-animations=false\n"
    )
    namespace = "http://openbox.org/3.4/rc"
    xml.register_namespace("", namespace)
    tree = xml.parse("/etc/xdg/openbox/rc.xml")
    keyboard = tree.find("{*}keyboard")
    tree.find("{*}desktops/{*}number").text = "1"
    if Path("/usr/share/themes/Breeze-ob/openbox-3").exists():
        tree.find("{*}theme/{*}name").text = "Breeze-ob"
    for size in tree.findall("{*}theme/{*}font/{*}size"):
        size.text = "10"
    for node in list(keyboard):
        if node.get("key", "").lower() in {"w-" + key for key, _, _ in APPS.values()}:
            keyboard.remove(node)
    launchers = []
    for key, app, icon in APPS.values():
        if not Path("/usr/bin", app.split(" ")[0]).exists():
            continue
        binding = xml.SubElement(keyboard, "keybind", key="W-" + key)
        action = xml.SubElement(binding, "action", name="Execute")
        xml.SubElement(action, "command").text = app
        if icon == "thunar":
            Path("/run/files.desktop").write_text(
                "[Desktop Entry]\nName=Documents\nType=Application\nIcon=folder\nExec=" + app + "\n"
            )
            icon = "/run/files"
        launchers.append(f"launcher_item_app = {icon}.desktop\n")
    tree.write("/run/desktop.xml", encoding="utf-8")
    Path("/run/panel").write_text("""
rounded = 0
border_width = 0
background_color = #182432 100
rounded = 6
border_width = 0
background_color = #34465c 100
panel_items = LTC
panel_position = bottom center horizontal
panel_size = 100% 50
panel_padding = 12 5 10
panel_background_id = 1
panel_layer = top
launcher_padding = 4 3 12
launcher_icon_size = 30
launcher_icon_theme = Adwaita
launcher_tooltip = 1
taskbar_hide_different_desktop = 1
taskbar_mode = single_desktop
taskbar_padding = 6 2 6
taskbar_name = 0
task_maximum_size = 195 38
task_padding = 10 7 8
task_font = Sans 10
task_font_color = #d0dce9 100
task_active_font_color = #ffffff 100
task_active_background_id = 2
task_tooltip = 1
time1_format = %H:%M
time1_font = Sans Bold 11
clock_font_color = #ffffff 100
clock_padding = 8 2
""" + "".join(launchers))
    manager = subprocess.Popen(["openbox", "--sm-disable", "--config-file", "/run/desktop.xml"])
    subprocess.run(["xsetroot", "-solid", "#304861", "-cursor_name", "left_ptr"], check=True)
    panel = subprocess.Popen(["tint2", "-c", "/run/panel"])
    subprocess.Popen(["thunar", str(HOME / "Documents")])
    while manager.poll() is None and panel.poll() is None:
        time.sleep(1)
    raise RuntimeError("An application desktop service stopped.")


if __name__ == "__main__":
    guest()
