#include "Directories.h"
#include "Font.h"
#include "Laptop.h"
#include "BobbyRShipments.h"
#include "BobbyR.h"
#include "Text.h"
#include "BobbyRGuns.h"
#include "Cursors.h"
#include "BobbyRMailOrder.h"
#include "WordWrap.h"
#include "Button_System.h"
#include "Object_Cache.h"
#include "Video.h"
#include "VSurface.h"
#include "Font_Control.h"
#include "Debug.h"

#include <string_theory/string>

#include <algorithm>
#include <vector>


#define BOBBYR_SHIPMENT_TITLE_TEXT_FONT		FONT14ARIAL
#define BOBBYR_SHIPMENT_TITLE_TEXT_COLOR	157

#define BOBBYR_SHIPMENT_STATIC_TEXT_FONT	FONT12ARIAL
#define BOBBYR_SHIPMENT_STATIC_TEXT_COLOR	145


#define BOBBYR_BOBBY_RAY_TITLE_X		LAPTOP_SCREEN_UL_X + 171
#define BOBBYR_BOBBY_RAY_TITLE_Y		LAPTOP_SCREEN_WEB_UL_Y + 3

#define BOBBYR_ORDER_FORM_TITLE_X		BOBBYR_BOBBY_RAY_TITLE_X
#define BOBBYR_ORDER_FORM_TITLE_Y		BOBBYR_BOBBY_RAY_TITLE_Y + 37
#define BOBBYR_ORDER_FORM_TITLE_WIDTH		159

#define BOBBYR_SHIPMENT_DELIVERY_GRID_X		LAPTOP_SCREEN_UL_X + 2
#define BOBBYR_SHIPMENT_DELIVERY_GRID_Y		BOBBYR_SHIPMENT_ORDER_GRID_Y
#define BOBBYR_SHIPMENT_DELIVERY_GRID_WIDTH	183

#define BOBBYR_SHIPMENT_ORDER_GRID_X		LAPTOP_SCREEN_UL_X + 223
#define BOBBYR_SHIPMENT_ORDER_GRID_Y		LAPTOP_SCREEN_WEB_UL_Y + 62


#define BOBBYR_SHIPMENT_BACK_BUTTON_X		(STD_SCREEN_X + 130)
#define BOBBYR_SHIPMENT_HOME_BUTTON_X		(STD_SCREEN_X + 515)
#define BOBBYR_SHIPMENT_BUTTON_Y		(STD_SCREEN_Y + 400 + LAPTOP_SCREEN_WEB_DELTA_Y + 4)

#define BOBBYR_SHIPMENT_NUM_PREVIOUS_SHIPMENTS	13



#define BOBBYR_SHIPMENT_ORDER_NUM_X	(STD_SCREEN_X + 116)
#define BOBBYR_SHIPMENT_ORDER_NUM_START_Y	(STD_SCREEN_Y + 144)
#define BOBBYR_SHIPMENT_ORDER_NUM_WIDTH	64

#define BOBBYR_SHIPMENT_GAP_BTN_LINES	20


#define BOBBYR_SHIPMENT_SHIPMENT_ORDER_NUM_X	BOBBYR_SHIPMENT_ORDER_NUM_X
#define BOBBYR_SHIPMENT_SHIPMENT_ORDER_NUM_Y	(STD_SCREEN_Y + 117)

#define BOBBYR_SHIPMENT_NUM_ITEMS_X	(STD_SCREEN_X + 183)
#define BOBBYR_SHIPMENT_NUM_ITEMS_Y	BOBBYR_SHIPMENT_SHIPMENT_ORDER_NUM_Y
#define BOBBYR_SHIPMENT_NUM_ITEMS_WIDTH	116


static cache_key_t const guiBobbyRShipmentGrid{ LAPTOPDIR "/bobbyray_onorder.sti" };

static BOOLEAN gfBobbyRShipmentsDirty = FALSE;

static INT32 giBobbyRShipmentSelectedShipment = -1;
// One snapshot for the rows, hit regions, and selected order.
static std::vector<INT32> gVisibleShipmentIndices;

//Back Button
static void BtnBobbyRShipmentBackCallback(GUI_BUTTON* btn, UINT32 reason);
static BUTTON_PICS* guiBobbyRShipmentBackImage;
static GUIButtonRef guiBobbyRShipmetBack;

//Home Button
static void BtnBobbyRShipmentHomeCallback(GUI_BUTTON* btn, UINT32 reason);
static BUTTON_PICS* giBobbyRShipmentHomeImage;
static GUIButtonRef guiBobbyRShipmentHome;


static MOUSE_REGION gSelectedPreviousShipmentsRegion[BOBBYR_SHIPMENT_NUM_PREVIOUS_SHIPMENTS];


static GUIButtonRef MakeButton(BUTTON_PICS* img, const ST::string& text, INT16 x, GUI_CALLBACK click)
{
	const INT16 shadow_col = BOBBYR_GUNS_SHADOW_COLOR;
	GUIButtonRef const btn = CreateIconAndTextButton(img, text, BOBBYR_GUNS_BUTTON_FONT, BOBBYR_GUNS_TEXT_COLOR_ON, shadow_col, BOBBYR_GUNS_TEXT_COLOR_OFF, shadow_col, x, BOBBYR_SHIPMENT_BUTTON_Y, MSYS_PRIORITY_HIGH, click);
	btn->SetCursor(CURSOR_LAPTOP_SCREEN);
	return btn;
}


static void CreatePreviousShipmentsMouseRegions(void);


static bool IsShipmentVisible(INT32 index)
{
	if (index < 0 || static_cast<std::size_t>(index) >= gpNewBobbyrShipments.size()) return false;
	const auto& shipment = gpNewBobbyrShipments[index];
	return shipment.fActive && shipment.fDisplayedInShipmentPage;
}


void EnterBobbyRShipments()
{
	InitBobbyRWoodBackground();

	guiBobbyRShipmentBackImage = LoadButtonImage(LAPTOPDIR "/cataloguebutton.sti", 0, 1);
	guiBobbyRShipmetBack = MakeButton(guiBobbyRShipmentBackImage, BobbyROrderFormText[BOBBYR_BACK], BOBBYR_SHIPMENT_BACK_BUTTON_X, BtnBobbyRShipmentBackCallback);

	giBobbyRShipmentHomeImage = UseLoadedButtonImage(guiBobbyRShipmentBackImage, 0, 1);
	guiBobbyRShipmentHome = MakeButton(giBobbyRShipmentHomeImage, BobbyROrderFormText[BOBBYR_HOME], BOBBYR_SHIPMENT_HOME_BUTTON_X, BtnBobbyRShipmentHomeCallback);

	CreateBobbyRayOrderTitle();

	Assert(gpNewBobbyrShipments.size() <= INT32_MAX);
	gVisibleShipmentIndices.clear();
	for (INT32 i = static_cast<INT32>(gpNewBobbyrShipments.size());
	     i > 0 && gVisibleShipmentIndices.size() < BOBBYR_SHIPMENT_NUM_PREVIOUS_SHIPMENTS; --i)
	{
		if (IsShipmentVisible(i - 1)) gVisibleShipmentIndices.push_back(i - 1);
	}
	std::reverse(gVisibleShipmentIndices.begin(), gVisibleShipmentIndices.end());
	giBobbyRShipmentSelectedShipment = gVisibleShipmentIndices.empty() ? -1 : gVisibleShipmentIndices.back();
	gfBobbyRShipmentsDirty = FALSE;

	CreatePreviousShipmentsMouseRegions();
}


static void RemovePreviousShipmentsMouseRegions(void);


void ExitBobbyRShipments()
{
	DeleteBobbyRWoodBackground();
	DestroyBobbyROrderTitle();

	RemoveVObject(guiBobbyRShipmentGrid);

	UnloadButtonImage( guiBobbyRShipmentBackImage );
	UnloadButtonImage( giBobbyRShipmentHomeImage );
	RemoveButton( guiBobbyRShipmetBack );
	RemoveButton( guiBobbyRShipmentHome );

	RemovePreviousShipmentsMouseRegions();
	gVisibleShipmentIndices.clear();
}

void HandleBobbyRShipments()
{
	if( gfBobbyRShipmentsDirty )
	{
		gfBobbyRShipmentsDirty = FALSE;

		RenderBobbyRShipments();
	}
}


static void DisplayPreviousShipments(void);
static void DisplayShipmentGrid(void);
static void DisplayShipmentTitles(void);


void RenderBobbyRShipments()
{
//  HVOBJECT hPixHandle;

	DrawBobbyRWoodBackground();

	DrawBobbyROrderTitle();

	//Output the title
	DrawTextToScreen(gzBobbyRShipmentText[BOBBYR_SHIPMENT__TITLE], BOBBYR_ORDER_FORM_TITLE_X, BOBBYR_ORDER_FORM_TITLE_Y, BOBBYR_ORDER_FORM_TITLE_WIDTH, BOBBYR_SHIPMENT_TITLE_TEXT_FONT, BOBBYR_SHIPMENT_TITLE_TEXT_COLOR, FONT_MCOLOR_BLACK, CENTER_JUSTIFIED);

	DisplayShipmentGrid();

	const INT32 index = giBobbyRShipmentSelectedShipment;
	if (IsShipmentVisible(index))
	{
		DisplayPurchasedItems(FALSE, BOBBYR_SHIPMENT_ORDER_GRID_X, BOBBYR_SHIPMENT_ORDER_GRID_Y,
			&gpNewBobbyrShipments[index].BobbyRayPurchase[0], FALSE, index);
	}
	else
	{
		DisplayPurchasedItems(FALSE, BOBBYR_SHIPMENT_ORDER_GRID_X, BOBBYR_SHIPMENT_ORDER_GRID_Y, nullptr, TRUE, -1);
	}

	DisplayShipmentTitles();
	DisplayPreviousShipments();

	MarkButtonsDirty( );
	RenderWWWProgramTitleBar( );
	InvalidateRegion(LAPTOP_SCREEN_UL_X,LAPTOP_SCREEN_WEB_UL_Y,LAPTOP_SCREEN_LR_X,LAPTOP_SCREEN_WEB_LR_Y);
}


static void BtnBobbyRShipmentBackCallback(GUI_BUTTON* btn, UINT32 reason)
{
	if (reason & MSYS_CALLBACK_REASON_POINTER_UP)
	{
		guiCurrentLaptopMode = LAPTOP_MODE_BOBBY_R_MAILORDER;
	}
}


static void BtnBobbyRShipmentHomeCallback(GUI_BUTTON* btn, UINT32 reason)
{
	if (reason & MSYS_CALLBACK_REASON_POINTER_UP)
	{
		guiCurrentLaptopMode = LAPTOP_MODE_BOBBY_R;
	}
}


static void DisplayShipmentGrid(void)
{
	// Shipment Order Grid
	BltVideoObject(FRAME_BUFFER, guiBobbyRShipmentGrid, 0, BOBBYR_SHIPMENT_DELIVERY_GRID_X, BOBBYR_SHIPMENT_DELIVERY_GRID_Y);

	// Order Grid
	BltVideoObject(FRAME_BUFFER, guiBobbyRShipmentGrid, 1, BOBBYR_SHIPMENT_ORDER_GRID_X,    BOBBYR_SHIPMENT_ORDER_GRID_Y);
}


static void DisplayShipmentTitles(void)
{
	//output the order #
	DrawTextToScreen(gzBobbyRShipmentText[BOBBYR_SHIPMENT__ORDERED_ON], BOBBYR_SHIPMENT_SHIPMENT_ORDER_NUM_X, BOBBYR_SHIPMENT_SHIPMENT_ORDER_NUM_Y, BOBBYR_SHIPMENT_ORDER_NUM_WIDTH, BOBBYR_SHIPMENT_STATIC_TEXT_FONT, BOBBYR_SHIPMENT_STATIC_TEXT_COLOR, FONT_MCOLOR_BLACK, CENTER_JUSTIFIED);

	//Output the # of items
	DrawTextToScreen(gzBobbyRShipmentText[BOBBYR_SHIPMENT__NUM_ITEMS], BOBBYR_SHIPMENT_NUM_ITEMS_X, BOBBYR_SHIPMENT_NUM_ITEMS_Y, BOBBYR_SHIPMENT_NUM_ITEMS_WIDTH, BOBBYR_SHIPMENT_STATIC_TEXT_FONT, BOBBYR_SHIPMENT_STATIC_TEXT_COLOR, FONT_MCOLOR_BLACK, CENTER_JUSTIFIED);
}


static void DisplayPreviousShipments(void)
{
	UINT16 y = BOBBYR_SHIPMENT_ORDER_NUM_START_Y;
	for (const INT32 index : gVisibleShipmentIndices)
	{
		if (IsShipmentVisible(index))
		{
			const auto& shipment = gpNewBobbyrShipments[index];
			const UINT8 color = index == giBobbyRShipmentSelectedShipment ? FONT_MCOLOR_WHITE : BOBBYR_SHIPMENT_STATIC_TEXT_COLOR;
			const ST::string date = ST::format("{} {}", gpGameClockString, shipment.uiOrderedOnDayNum);
			DrawTextToScreen(date, BOBBYR_SHIPMENT_ORDER_NUM_X, y, BOBBYR_SHIPMENT_ORDER_NUM_WIDTH,
				BOBBYR_SHIPMENT_STATIC_TEXT_FONT, color, 0, CENTER_JUSTIFIED);

			UINT32 quantity = 0;
			for (UINT32 i = 0; i < shipment.ubNumberPurchases; ++i)
			{
				quantity += shipment.BobbyRayPurchase[i].ubNumberPurchased;
			}
			DrawTextToScreen(ST::format("{}", quantity), BOBBYR_SHIPMENT_NUM_ITEMS_X, y,
				BOBBYR_SHIPMENT_NUM_ITEMS_WIDTH, BOBBYR_SHIPMENT_STATIC_TEXT_FONT, color, 0, CENTER_JUSTIFIED);
		}
		y += BOBBYR_SHIPMENT_GAP_BTN_LINES;
	}
}


static void SelectPreviousShipmentsRegionCallBack(MOUSE_REGION* pRegion, UINT32 iReason);


static void CreatePreviousShipmentsMouseRegions(void)
{
	UINT32 uiCnt;
	UINT16	usPosY = BOBBYR_SHIPMENT_ORDER_NUM_START_Y;
	UINT16	usWidth = BOBBYR_SHIPMENT_DELIVERY_GRID_WIDTH;
	UINT16	usHeight = GetFontHeight( BOBBYR_SHIPMENT_STATIC_TEXT_FONT );
	const auto uiNumItems = gVisibleShipmentIndices.size();

	for( uiCnt=0; uiCnt<uiNumItems; uiCnt++ )
	{
		MSYS_DefineRegion(&gSelectedPreviousShipmentsRegion[uiCnt], BOBBYR_SHIPMENT_ORDER_NUM_X, usPosY,
					(UINT16)(BOBBYR_SHIPMENT_ORDER_NUM_X+usWidth),
					(UINT16)(usPosY+usHeight),
					MSYS_PRIORITY_HIGH, CURSOR_WWW, MSYS_NO_CALLBACK,
					SelectPreviousShipmentsRegionCallBack);
		MSYS_SetRegionUserData( &gSelectedPreviousShipmentsRegion[uiCnt], 0, uiCnt);

		usPosY += BOBBYR_SHIPMENT_GAP_BTN_LINES;
	}
}


static void RemovePreviousShipmentsMouseRegions(void)
{
	UINT32 uiCnt;
	const auto uiNumItems = gVisibleShipmentIndices.size();


	for( uiCnt=0; uiCnt<uiNumItems; uiCnt++ )
	{
		MSYS_RemoveRegion( &gSelectedPreviousShipmentsRegion[uiCnt] );
	}
}


static void SelectPreviousShipmentsRegionCallBack(MOUSE_REGION* pRegion, UINT32 iReason)
{
	if (guiCurrentLaptopMode == LAPTOP_MODE_BOBBYR_SHIPMENTS && (iReason & MSYS_CALLBACK_REASON_POINTER_UP))
	{
		const auto row = static_cast<std::size_t>(MSYS_GetRegionUserData(pRegion, 0));
		if (row >= gVisibleShipmentIndices.size()) return;

		const INT32 index = gVisibleShipmentIndices[row];
		if (!IsShipmentVisible(index)) return;

		giBobbyRShipmentSelectedShipment = index;
		gfBobbyRShipmentsDirty = TRUE;
	}
}
