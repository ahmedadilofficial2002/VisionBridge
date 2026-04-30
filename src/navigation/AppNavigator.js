// ─── VisionBridge Navigation ───────────────────────────────────────────────────
import React from 'react';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';

import WelcomeScreen    from '../screens/WelcomeScreen';
import BlindLoginScreen from '../screens/BlindLoginScreen';
import BlindHomeScreen  from '../screens/BlindHomeScreen';
import FamilyLoginScreen from '../screens/FamilyLoginScreen';
import FamilyHomeScreen  from '../screens/FamilyHomeScreen';
import BlindHelpCallScreen from '../screens/BlindHelpCallScreen';
import FamilyHelpCallScreen from '../screens/FamilyHelpCallScreen';

const Stack = createNativeStackNavigator();

export default function AppNavigator() {
  return (
    <NavigationContainer>
      <Stack.Navigator
        initialRouteName="Welcome"
        screenOptions={{ headerShown: false, animation: 'fade' }}
      >
        <Stack.Screen name="Welcome"      component={WelcomeScreen} />
        <Stack.Screen name="BlindLogin"   component={BlindLoginScreen} />
        <Stack.Screen name="BlindHome"    component={BlindHomeScreen} />
        <Stack.Screen name="BlindHelpCall" component={BlindHelpCallScreen} />
        <Stack.Screen name="FamilyLogin"  component={FamilyLoginScreen} />
        <Stack.Screen name="FamilyHome"   component={FamilyHomeScreen} />
        <Stack.Screen name="FamilyHelpCall" component={FamilyHelpCallScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
