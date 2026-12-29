#include "GameLoop.h"
#include "GameVersion.h"
#include "Input.h"
#include "MouseSystem.h"
#include "SGP.h"
#include "Screens.h"
#include "ShopKeeper_Interface.h"
#include "Tactical_Placement_GUI.h"
#include "Cursors.h"
#include "Init.h"
#include "Music_Control.h"
#include "Sys_Globals.h"
#include "Laptop.h"
#include "MapScreen.h"
#include "Game_Clock.h"
#include "Map_Screen_Interface.h"
#include "Tactical_Save.h"
#include "GameSettings.h"
#include "GameInstance.h"
#include "ContentManager.h"
#include "Text.h"
#include "HelpScreen.h"
#include "SaveLoadGame.h"
#include "Options_Screen.h"
#include "Button_System.h"
#include "Font_Control.h"
#include "UILayout.h"
#include "GameMode.h"
#include "FPS.h"
#include "Logger.h"

#include <string_theory/format>
#include <string_theory/string>

#include <stdexcept>


#if !defined(__EMSCRIPTEN__) && !defined(__ANDROID__)
#if defined(SC13_CONTAINER_ASSET_FIXTURE_QA)
#include "CoopAssetContainerFixture.inc"
#endif
#include "CoopM0Probe.inc"
#include "CoopBootstrapProof.inc"
#include "CoopSessionProof.inc"
#if defined(SC13_CONTAINER_ASSET_FIXTURE_QA)
#include "CoopContainerShellFixture.inc"
#endif
#elif defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_V2_EXPERIMENT)
#include "CoopReplicaV2Probe.inc"
#elif defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_EXPERIMENT)
#include "CoopReplicaProbe.inc"
#endif

ScreenID guiCurrentScreen = ERROR_SCREEN; // XXX TODO001A had no explicit initialisation
ScreenID guiPendingScreen = NO_PENDING_SCREEN;

static BOOLEAN gfCheckForFreeSpaceOnHardDrive = FALSE;

// The InitializeGame function is responsible for setting up all data and Gaming Engine
// tasks which will run the game

void InitializeGame(void)
{
	UINT32				uiIndex;

	// Initlaize mouse subsystems
	InitButtonSystem();
	InitCursors( );

	// Init Fonts
	InitializeFonts();

	FPS::Init(GameLoop, gp10PointArial);

	InitTacticalSave();

	SLOGI("Version Label: {}", g_version_label);
	SLOGI("Version #:     {}", g_version_number);

	// Initialize Game Screens.
	for (uiIndex = 0; uiIndex < MAX_SCREENS; uiIndex++)
	{
		void (*const init)(void) = GameScreens[uiIndex].InitializeScreen;
		if (init) init();
	}

	//Init the help screen system
	InitHelpScreenSystem();

	//Loads the saved (if any) general JA2 game settings
	LoadGameSettings();

	//Initialize the Game options ( Gun nut, scifi and dif. levels
	InitGameOptions();

	// preload mapscreen graphics
	HandlePreloadOfMapGraphics( );

	guiCurrentScreen = INIT_SCREEN;
}


// The ShutdownGame function will free up/undo all things that were started in InitializeGame()
// It will also be responsible to making sure that all Gaming Engine tasks exit properly

void    ShutdownGame(void)
{
	// handle shutdown of game with respect to preloaded mapscreen graphics
	HandleRemovalOfPreLoadedMapGraphics( );

	ShutdownJA2( );

	//Save the general save game settings to disk
	SaveGameSettings();

	InitTacticalSave();
}


static void HandleNewScreenChange(UINT32 uiNewScreen, UINT32 uiOldScreen);


static bool IsInputBlockingTransition(ScreenID screen)
{
	return screen == FADE_SCREEN || screen == SEX_SCREEN;
}


static void DispatchGameScreenInput()
{
	InputAtom InputEvent;

	auto const MousePos{ GetMousePos() };
	const BOOLEAN usingTouch = gfIsUsingTouch;
	MusicPoll();

	// Keep the blocker for the release of a press that outlives the transition.
	// Refresh priority in case the destination has created its own regions.
	static MOUSE_REGION blocker;
	static bool blockerActive = false;
	auto const transition = [] {
		return !gfInMsgBox &&
			(IsInputBlockingTransition(guiCurrentScreen) || IsInputBlockingTransition(guiPendingScreen));
	};
	auto const installBlocker = [&] {
		MSYS_DefineRegion(&blocker, 0, 0, SCREEN_WIDTH, SCREEN_HEIGHT,
			MSYS_PRIORITY_HIGHEST, MSYS_NO_CURSOR, MSYS_NO_CALLBACK,
			[](MOUSE_REGION*, UINT32) {});
		blockerActive = true;
	};
	if (blockerActive) MSYS_RemoveRegion(&blocker);
	if (blockerActive || transition()) installBlocker();

	HandleSingleClicksAndButtonRepeats();
	// Specific-event dequeue only examines the head. Drain the whole queue
	// while blocked, including keyboard/text interleaved with mouse and touch.
	while (blockerActive ? DequeueEvent(&InputEvent) :
		DequeueSpecificEvent(&InputEvent, MOUSE_EVENTS | TOUCH_EVENTS))
	{
		if (!(InputEvent.usEvent & (MOUSE_EVENTS | TOUCH_EVENTS))) continue;
		// Region callbacks and button anchors can also read the global pointer position.
		gusMouseXPos = InputEvent.pointerX;
		gusMouseYPos = InputEvent.pointerY;
		gfIsUsingTouch = (InputEvent.usEvent & TOUCH_EVENTS) != 0;
		MouseSystemHook(InputEvent.usEvent, InputEvent.usParam, gusMouseXPos, gusMouseYPos);
		// A callback can start a transition before the rest of this batch.
		if (!blockerActive && transition()) installBlocker();
	}
	// Unqueued mouse motion still updates hover at the latest position, after the batch.
	gusMouseXPos = MousePos.iX;
	gusMouseYPos = MousePos.iY;
	gfIsUsingTouch = usingTouch;
	MouseSystemHook(MOUSE_POS, 0, MousePos.iX, MousePos.iY);
	if (blockerActive && !IsMainFingerDown() &&
		!IsMouseButtonDown(MOUSE_BUTTON_LEFT) && !IsMouseButtonDown(MOUSE_BUTTON_MIDDLE) &&
		!IsMouseButtonDown(MOUSE_BUTTON_RIGHT) && !IsMouseButtonDown(MOUSE_BUTTON_X1) &&
		!IsMouseButtonDown(MOUSE_BUTTON_X2))
	{
		MSYS_RemoveRegion(&blocker);
		blockerActive = false;
	}
}


// This is the main Gameloop. This should eventually by one big switch statement which represents
// the state of the game (i.e. Main Menu, PC Generation, Combat loop, etc....)
// This function exits constantly and reenters constantly
void GameLoop(void)
try
{
#if !defined(__EMSCRIPTEN__) && !defined(__ANDROID__)
#if defined(SC13_CONTAINER_ASSET_FIXTURE_QA)
    if(coopAssetContainerFixtureTick())return;
    if(coopContainerShellFixtureTick())return;
#endif
	if (coopSessionTick()) return;
	if (coopBootstrapTick()) return;
	if (m0Probe().tick()) return;
#elif defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_V2_EXPERIMENT)
	if (replicaV2Tick()) return;
#elif defined(__EMSCRIPTEN__) && defined(SC13_REPLICA_EXPERIMENT)
	if (replicaProbeTick()) return;
#endif
	ScreenID uiOldScreen = guiCurrentScreen;
	DispatchGameScreenInput();


	if ( gfGlobalError )
	{
		guiCurrentScreen = ERROR_SCREEN;
	}


	//if we are to check for free space on the hard drive
	if( gfCheckForFreeSpaceOnHardDrive )
	{
		//only if we are in a screen that can get this check
		if( guiCurrentScreen == MAP_SCREEN || guiCurrentScreen == GAME_SCREEN || guiCurrentScreen == SAVE_LOAD_SCREEN )
		{
			// Make sure the user has enough hard drive space in home and temp dir
			uint64_t uiSpaceOnDrivePrivate = GCM->userPrivateFiles()->getFreeSpace("");
			uint64_t uiSpaceOnDriveTemp = GCM->tempFiles()->getFreeSpace("");
			uint64_t uiSpaceOnDrive = std::min(uiSpaceOnDrivePrivate, uiSpaceOnDriveTemp);
			if( uiSpaceOnDrive < REQUIRED_FREE_SPACE )
			{
				ST::string zSpaceOnDrive = ST::format("{.2f}", uiSpaceOnDrive / (FLOAT)BYTESINMEGABYTE);

				ST::string zText = st_format_printf(pMessageStrings[ MSG_LOWDISKSPACE_WARNING ], zSpaceOnDrive, "20");

				if( guiPreviousOptionScreen == MAP_SCREEN )
					DoMapMessageBox( MSG_BOX_BASIC_STYLE, zText, MAP_SCREEN, MSG_BOX_FLAG_OK, NULL );
				else
					DoMessageBox( MSG_BOX_BASIC_STYLE, zText, GAME_SCREEN, MSG_BOX_FLAG_OK, NULL, NULL );
			}
			gfCheckForFreeSpaceOnHardDrive = FALSE;
		}
	}

	// ATE: Force to be in message box screen!
	if ( gfInMsgBox )
	{
		guiPendingScreen = MSG_BOX_SCREEN;
	}

	if ( guiPendingScreen != NO_PENDING_SCREEN )
	{
		// Based on active screen, deinit!
		if( guiPendingScreen != guiCurrentScreen )
		{
			switch( guiCurrentScreen )
			{
				case MAP_SCREEN:
					if( guiPendingScreen != MSG_BOX_SCREEN )
					{
						EndMapScreen( FALSE );
					}
					break;
				case LAPTOP_SCREEN:
					ExitLaptop();
					break;
				default:
					break;
			}
		}

		// if the screen has chnaged
		if( uiOldScreen != guiPendingScreen )
		{
			// Set the fact that the screen has changed
			uiOldScreen = guiPendingScreen;

			HandleNewScreenChange( guiPendingScreen, guiCurrentScreen );
		}
		guiCurrentScreen = guiPendingScreen;
		guiPendingScreen = NO_PENDING_SCREEN;

	}



	uiOldScreen = (*(GameScreens[guiCurrentScreen].HandleScreen))();

	// if the screen has chnaged
	if( uiOldScreen != guiCurrentScreen )
	{
		HandleNewScreenChange( uiOldScreen, guiCurrentScreen );
		guiCurrentScreen = uiOldScreen;
	}

	// Call the special version of RefreshScreen that respects the
	// user defined FPS limit in game.json.
	extern void RefreshScreenCapped();
	RefreshScreenCapped();

	guiGameCycleCounter++;

	UpdateClock();

}
catch (std::exception const& e)
{
	guiPreviousOptionScreen = guiCurrentScreen;
	char const* what = "file";
	ST::string success = "failed";
	char const* attach = "";

	if (guiCurrentScreen != MAINMENU_SCREEN)
	{
		if (gfEditMode && GameMode::getInstance()->isEditorMode())
		{
			what = "map";
			if (SaveWorldAbsolute("error.dat"))
			{
				success = "succeeded (error.dat)";
				attach = " Do not forget to attach the map.";
			}
		}
		else
		{
			what = "savegame";
			auto saveName = GetErrorSaveName();
			if (SaveGame(saveName, "error savegame"))
			{
				success = ST::format("succeeded ({}.sav)", saveName);
				attach = " Do not forget to attach the savegame.";
			}
		}
	}
	ST::string msg = ST::format(
		"{}\nCreating an emergency {} {}.\nPlease report this error with a description of the circumstances. {}",
		e.what(), what, success, attach
	);
	throw std::runtime_error(msg.c_str());
}


void SetPendingNewScreen(ScreenID const uiNewScreen)
{
	guiPendingScreen = uiNewScreen;
}


// Gets called when the screen changes, place any needed in code in here
static void HandleNewScreenChange(UINT32 uiNewScreen, UINT32 uiOldScreen)
{
	//if we are not going into the message box screen, and we didnt just come from it
	if( ( uiNewScreen != MSG_BOX_SCREEN && uiOldScreen != MSG_BOX_SCREEN ) )
	{
		//reset the help screen
		NewScreenSoResetHelpScreen( );
	}
}


void HandleShortCutExitState()
{
	SLOGI("User pressed ESCape, TERMINATING");

	// Use YES/NO pop up box, setup for particular screen
	switch (guiCurrentScreen)
	{
		case DEBUG_SCREEN:
		case EDIT_SCREEN:
		case ERROR_SCREEN:
			// Do not prompt if error or editor
			requestGameExit();
			break;

		case LAPTOP_SCREEN:
			DoLapTopSystemMessageBox(pMessageStrings[MSG_EXITGAME], LAPTOP_SCREEN, MSG_BOX_FLAG_YESNO, EndGameMessageBoxCallBack);
			break;

		case MAP_SCREEN:
			DoMapMessageBox(MSG_BOX_BASIC_STYLE, pMessageStrings[MSG_EXITGAME], MAP_SCREEN, MSG_BOX_FLAG_YESNO, EndGameMessageBoxCallBack);
			return;

		case SHOPKEEPER_SCREEN:
			DoSkiMessageBox(pMessageStrings[MSG_EXITGAME], SHOPKEEPER_SCREEN, MSG_BOX_FLAG_YESNO, EndGameMessageBoxCallBack);
			break;

		default:
		{ // set up for all otherscreens
			SGPBox const pCenteringRect = { 0, 0, SCREEN_WIDTH, INV_INTERFACE_START_Y };
			DoMessageBox(MSG_BOX_BASIC_STYLE, pMessageStrings[MSG_EXITGAME], guiCurrentScreen, MSG_BOX_FLAG_YESNO, EndGameMessageBoxCallBack, &pCenteringRect);
			break;
		}
	}
}


void EndGameMessageBoxCallBack(MessageBoxReturnValue const bExitValue)
{
	// yes, so start over, else stay here and do nothing for now
	if( bExitValue == MSG_BOX_RETURN_YES )
	{
		requestGameExit();
	}

	//If we are in the tactical placement gui, we need this flag set so the interface is updated.
	if( gfTacticalPlacementGUIActive )
	{
		gfTacticalPlacementGUIDirty = TRUE;
		gfValidLocationsChanged = TRUE;
	}
}


void NextLoopCheckForEnoughFreeHardDriveSpace()
{
	gfCheckForFreeSpaceOnHardDrive = TRUE;
}
