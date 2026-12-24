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
  readonly property var providers: [claude, codex, grok]
  readonly property var barProviders: setting("showGrokInBar", false) === true
    && (grok.stats.weekly || grok.stats.monthly) ? providers : [claude, codex]

  function stamp(time) {
    return Qt.formatDateTime(new Date(time), "yy-MM-dd HH:mm")
  }

  function resync() {
    now = Date.now()
    claude.reload()
    codex.reload()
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
    property string company: ""
    property string product: name
    property string usageUrl: ""
    required property color tint
    required property url logo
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
    company: "Anthropic"
    usageUrl: "https://claude.ai/settings/usage"
    tint: "#D97757"
    logo: root.assets + "claude.svg"
  }
  Provider {
    id: codex
    key: "codex"
    name: "OpenAI"
    company: name
    product: "ChatGPT"
    usageUrl: "https://chatgpt.com/settings/usage?tab=overview"
    tint: "#88C0D0"
    logo: "file://" + root.home + "/.local/share/icons/hicolor/scalable/apps/chatgpt.svg"
  }
  Provider {
    id: grok
    key: "grok"
    name: "Grok"
    tint: "#D8DEE9"
    logo: root.assets + "grok.svg"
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
      color: "white"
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
          Image {
            source: slot.modelData.logo
            width: Commons.Style.space(15)
            height: width
            sourceSize.width: 64
            fillMode: Image.PreserveAspectFit
          }
          Meter {
            anchors.verticalCenter: parent.verticalCenter
            width: Commons.Style.space(48)
            height: Commons.Style.space(5)
            tint: slot.modelData.tint
            opacity: slot.stats.stale ? 0.5 : 1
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
            width: body.width
            spacing: Commons.Style.space(12)
            Divider {}
            Row {
              spacing: Commons.Style.space(8)
              Image {
                width: Commons.Style.space(18)
                height: width
                sourceSize.width: 64
                source: section.modelData.logo
                fillMode: Image.PreserveAspectFit
              }
              Label {
                visible: section.modelData.company !== ""
                text: section.modelData.company + " ·"
                color: section.modelData.tint
              }
              Label {
                text: section.modelData.product
                font.underline: section.modelData.usageUrl !== ""
                font.bold: true
                color: section.modelData.tint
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
                  tint: section.modelData.tint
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
