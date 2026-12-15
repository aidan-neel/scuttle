import SwiftUI

enum MynaIcon: String {
    case archive = "Archive"
    case arrowDownCircle = "ArrowDownCircle"
    case arrowLeftRight = "ArrowLeftRight"
    case arrowUp = "ArrowUp"
    case arrowUpLeft = "ArrowUpLeft"
    case arrowUpRight = "ArrowUpRight"
    case box = "Box"
    case chartLine = "ChartLine"
    case check = "Check"
    case checkCircleSolid = "CheckCircleSolid"
    case chevronDown = "ChevronDown"
    case chevronLeft = "ChevronLeft"
    case chevronRight = "ChevronRight"
    case chevronsUpDown = "ChevronsUpDown"
    case clipboard = "Clipboard"
    case codeSquare = "CodeSquare"
    case cog = "Cog"
    case copy = "Copy"
    case dangerCircle = "DangerCircle"
    case dots = "Dots"
    case editOne = "EditOne"
    case eye = "Eye"
    case eyeOff = "EyeOff"
    case file = "File"
    case folder = "Folder"
    case folderKanban = "FolderKanban"
    case globe = "Globe"
    case image = "Image"
    case lightningSolid = "LightningSolid"
    case link = "Link"
    case lock = "Lock"
    case mail = "Mail"
    case monitor = "Monitor"
    case panelLeftSolid = "PanelLeftSolid"
    case pencil = "Pencil"
    case pin = "Pin"
    case pinSolid = "PinSolid"
    case plus = "Plus"
    case plusCircle = "PlusCircle"
    case questionCircle = "QuestionCircle"
    case refresh = "Refresh"
    case scan = "Scan"
    case search = "Search"
    case servers = "Servers"
    case sparkles = "Sparkles"
    case star = "Star"
    case starSolid = "StarSolid"
    case tag = "Tag"
    case terminal = "Terminal"
    case trash = "Trash"
    case user = "User"
    case x = "X"
    case xCircleSolid = "XCircleSolid"

    var image: Image {
        let name = "Myna" + rawValue
        #if os(macOS)
        if let url = Bundle.module.url(forResource: rawValue, withExtension: "svg",
                                      subdirectory: "ScuttleIcons.xcassets/\(name).imageset"),
           let icon = NSImage(contentsOf: url) {
            return Image(nsImage: icon).renderingMode(.template)
        }
        #endif
        return Image(decorative: name, bundle: .module).renderingMode(.template)
    }
}

struct ScuttleIcon: View {
    let icon: MynaIcon
    let size: CGFloat

    init(_ icon: MynaIcon, size: CGFloat = 20) {
        self.icon = icon
        self.size = size
    }

    var body: some View {
        icon.image.resizable().scaledToFit().frame(width: size, height: size)
    }
}

extension Label where Title == Text, Icon == Image {
    init(_ title: String, icon: MynaIcon) {
        self.init { Text(title) } icon: { icon.image }
    }
}

extension Button where Label == SwiftUI.Label<Text, Image> {
    init(_ title: String, icon: MynaIcon, action: @escaping () -> Void) {
        self.init(action: action) { SwiftUI.Label(title, icon: icon) }
    }
}
