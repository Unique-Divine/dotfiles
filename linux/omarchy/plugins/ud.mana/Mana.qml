pragma ComponentBehavior: Bound
import QtQuick
import Quickshell
import Quickshell.Io
import qs.Commons as Commons
import qs.Ui
import "Usage.js" as Usage

Panel {
  id: root
  moduleName: "ud.mana"
  ipcTarget: moduleName
  implicitWidth: strip.implicitWidth
  implicitHeight: strip.implicitHeight

  Commons.Translations { id: strings; directory: Qt.resolvedUrl("i18n") }
  readonly property string home: Quickshell.env("HOME")
  readonly property string assets: "file://" + Quickshell.env("OMARCHY_PATH") +
    "/shell/plugins/agents/assets/"
  property double now: Date.now()
  readonly property var providers: [codex, claude, agy, grok]
  readonly property var barProviders: setting("showGrokInBar", false) === true
    && (grok.stats.weekly || grok.stats.monthly) ? providers : [codex, claude, agy]

  function stamp(time) {
    return Qt.formatDateTime(new Date(time), "yy-MM-dd HH:mm")
  }

  // Monochrome marks (Antigravity, Grok) follow the text they sit beside.
  // Black and white contrast equally with a color of luminance 0.18.
  function lightText(text) {
    return Commons.Util.luminance(text) > 0.18
  }
  function tintFor(provider, text) {
    return !provider.monochrome ? provider.tint : lightText(text) ? "#FFFFFF" : "#121317"
  }
  function logoFor(provider, text) {
    return !provider.monochrome ? provider.logo
      : assets + provider.key + (lightText(text) ? ".svg" : "-light.svg")
  }

  function resync() {
    now = Date.now()
    claude.reload()
    codex.reload()
    agy.reload()
    grok.reload()
  }
  onOpenedChanged: if (opened) resync()
  Timer {
    interval: 60000
    running: true
    repeat: true
    onTriggered: root.now = Date.now()
  }

  component Provider: FileView {
    id: source
    required property string key
    required property string name
    property string usageUrl: ""
    // Monochrome providers get their color and logo from tintFor and logoFor.
    property bool monochrome: false
    property color tint
    property url logo
    property var record: ({})
    readonly property var stats: Usage.snapshot(record, root.now)
    path: root.home + "/.local/state/omarchy/agents/usage/" + key + ".json"
    watchChanges: true
    printErrors: false
    onFileChanged: reload()
    onLoaded: { root.now = Date.now(); record = Usage.read(text()) }
    onLoadFailed: record = ({})
  }

  Provider {
    id: claude
    key: "claude"
    name: "Claude"
    usageUrl: "https://claude.ai/settings/usage"
    tint: "#D97757"
    logo: root.assets + "claude.svg"
  }
  Provider {
    id: codex
    key: "codex"
    name: "ChatGPT"
    usageUrl: "https://chatgpt.com/settings/usage?tab=overview"
    tint: "#88C0D0"
    logo: "file://" + root.home + "/.local/share/icons/hicolor/scalable/apps/chatgpt.svg"
  }
  Provider {
    id: grok
    key: "grok"
    name: "Grok"
    monochrome: true
  }

  Provider {
    id: agy
    key: "agy"
    name: "Antigravity"
    monochrome: true
  }

  component ProviderLogo: Image {
    required property Provider provider
    required property color text
    source: root.logoFor(provider, text)
    sourceSize.width: 64
    height: width
    fillMode: Image.PreserveAspectFit
    onStatusChanged: {
      if (status === Image.Error && provider === codex && source === provider.logo)
        source = root.assets + "codex.svg"
    }
  }

  component Meter: Rectangle {
    id: track
    required property color tint
    required property real fraction
    property real pace: -1
    radius: height / 2
    color: Qt.alpha(track.tint, 0.24)
    Rectangle {
      height: track.height
      width: track.width * track.fraction
      radius: track.radius
      color: track.tint
    }
    Rectangle {
      visible: track.pace >= 0
      x: Math.round((track.width - width) * track.pace)
      anchors.verticalCenter: parent.verticalCenter
      width: Commons.Style.space(2)
      height: track.height + Commons.Style.space(6)
      // White would vanish on a white fill.
      color: track.pace < track.fraction && Commons.Util.luminance(track.tint) > 0.9
        ? "#121317" : "white"
    }
  }

  component Divider: Rectangle {
    width: parent.width
    height: 1
    color: Qt.alpha(Commons.Color.popups.text, 0.15)
  }

  component Label: Text {
    textFormat: Text.PlainText
    color: Commons.Color.popups.text
    font.family: Commons.Style.font.family
    font.pixelSize: Commons.Style.font.body
    elide: Text.ElideRight
  }

  Row {
    id: strip
    anchors.centerIn: parent
    Repeater {
      model: root.barProviders
      delegate: WidgetButton {
        id: slot
        required property var modelData
        readonly property var stats: modelData.stats
        readonly property var allowance: stats.weekly ||
          (modelData.key === "grok" ? stats.monthly : null)
        bar: root.bar
        hasVisualContent: true
        fixedWidth: Commons.Style.space(78)
        tooltipText: modelData.name + " · " + (!allowance ? strings.t("missing")
          : allowance.expired ? strings.t("pending")
          : (stats.stale ? strings.t("stale") + " · " : "") +
            strings.t("left").arg(allowance.left) + (allowance.remaining
            ? " · " + strings.t("resets").arg(root.stamp(allowance.reset)) +
              " · " + allowance.remaining : ""))
        onPressed: root.toggle()
        Row {
          anchors.centerIn: parent
          spacing: Commons.Style.space(5)
          ProviderLogo {
            provider: slot.modelData
            text: root.barForeground
            width: Commons.Style.space(15)
          }
          Meter {
            anchors.verticalCenter: parent.verticalCenter
            width: Commons.Style.space(48)
            height: Commons.Style.space(5)
            tint: root.tintFor(slot.modelData, root.barForeground)
            opacity: !slot.allowance || slot.allowance.expired || slot.stats.stale ? 0.5 : 1
            fraction: slot.allowance ? slot.allowance.remainingFraction : 0
          }
        }
      }
    }
  }

  KeyboardPanel {
    id: card
    anchorItem: strip
    owner: root
    bar: root.bar
    open: root.opened
    focusTarget: scroll
    contentWidth: fittedContentWidth(Commons.Style.space(404))
    contentHeight: fittedContentHeight(body.implicitHeight)
    Flickable {
      id: scroll
      anchors.fill: parent
      contentHeight: body.implicitHeight
      boundsBehavior: Flickable.StopAtBounds
      clip: true
      Keys.onEscapePressed: root.close()
      Column {
        id: body
        width: scroll.width
        spacing: Commons.Style.space(16)
        Item {
          width: body.width
          height: heading.implicitHeight
          Label {
            id: heading
            text: strings.t("title")
            font.bold: true
            font.pixelSize: Commons.Style.font.subtitle
          }
          Label {
            anchors.right: parent.right
            anchors.verticalCenter: parent.verticalCenter
            text: strings.t("refresh") + " ↻"
            color: Commons.Color.accent
            opacity: refreshMouse.containsMouse ? 1 : 0.8
            MouseArea {
              id: refreshMouse
              anchors.fill: parent
              hoverEnabled: true
              cursorShape: Qt.PointingHandCursor
              onClicked: root.bar.run("omarchy-shell omarchy.agents refresh")
            }
          }
        }
        Repeater {
          model: root.providers
          delegate: Column {
            id: section
            required property var modelData
            readonly property var stats: modelData.stats
            readonly property color tint: root.tintFor(modelData, Commons.Color.popups.text)
            width: body.width
            spacing: Commons.Style.space(12)
            Divider {}
            Row {
              spacing: Commons.Style.space(8)
              ProviderLogo {
                width: Commons.Style.space(18)
                provider: section.modelData
                text: Commons.Color.popups.text
              }
              Label {
                text: section.modelData.name
                font.underline: section.modelData.usageUrl !== ""
                font.bold: true
                color: section.tint
                MouseArea {
                  anchors.fill: parent
                  enabled: section.modelData.usageUrl !== ""
                  cursorShape: Qt.PointingHandCursor
                  onClicked: Qt.openUrlExternally(section.modelData.usageUrl)
                }
              }
              Label {
                opacity: 0.72
                text: !section.stats.rows.length ? strings.t("missing")
                  : section.stats.stale ? strings.t("stale") : ""
              }
            }
            Repeater {
              model: section.stats.rows
              delegate: Column {
                id: line
                required property var modelData
                width: section.width
                spacing: Commons.Style.space(7)
                Item {
                  width: line.width
                  height: leftLabel.implicitHeight
                  Label {
                    width: parent.width - leftLabel.width - Commons.Style.space(8)
                    text: line.modelData.label + (line.modelData.expired ? ""
                      : "  ·  " + strings.t("used").arg(line.modelData.used))
                  }
                  Label {
                    id: leftLabel
                    anchors.right: parent.right
                    text: line.modelData.expired ? strings.t("pending")
                      : strings.t("left").arg(line.modelData.left)
                    font.bold: true
                  }
                }
                Meter {
                  width: line.width
                  height: Commons.Style.space(8)
                  tint: section.tint
                  fraction: line.modelData.remainingFraction
                  pace: line.modelData.pace
                  opacity: line.modelData.expired || section.stats.stale ? 0.5 : 1
                }
                Item {
                  width: line.width
                  height: resetLabel.implicitHeight
                  opacity: 0.8
                  Label {
                    id: resetLabel
                    text: isFinite(line.modelData.reset)
                      ? strings.t("resets").arg(root.stamp(line.modelData.reset))
                      : strings.t("unknown")
                  }
                  Label {
                    anchors.right: parent.right
                    text: line.modelData.remaining
                  }
                }
              }
            }
            Label {
              visible: section.stats.credits > 0
              width: section.width
              text: strings.t("credits").arg(section.stats.credits) +
                (isFinite(section.stats.expiry) ? "  ·  " +
                  strings.t("expires").arg(root.stamp(section.stats.expiry)) : "")
            }
          }
        }
        Column {
          width: body.width
          spacing: Commons.Style.space(12)
          Divider {}
          Label {
            opacity: 0.72
            width: body.width
            wrapMode: Text.WordWrap
            elide: Text.ElideNone
            font.pixelSize: Commons.Style.space(11)
            text: "│ " + strings.t("pace")
          }
        }
      }
    }
  }
}
