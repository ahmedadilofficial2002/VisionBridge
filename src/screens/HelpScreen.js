import React,{useEffect,useState,useRef} from 'react';
import {
View,Text,TouchableOpacity,
StyleSheet,Image
} from 'react-native';
import {SafeAreaView} from 'react-native-safe-area-context';
import {
 pullHelpAudio,
 pushHelpAudio,
 getLatestHelpFrame,
 endHelpSession
} from '../services/backend';

const API='http://192.168.1.132:5000';

export default function HelpScreen({route,navigation}){

const session=route.params.session;
const [frame,setFrame]=useState(null);
const [connected,setConnected]=useState(true);
const lastTs=useRef(0);

useEffect(()=>{

const videoPoll=setInterval(async()=>{
 try{
   let r=await getLatestHelpFrame(
      session.sessionId
   );

   if(r?.frame){
      setFrame(r.frame.image_b64);
   }
 }catch(e){}

},900);

const audioPoll=setInterval(async()=>{
 try{
   let a=await pullHelpAudio(
      session.sessionId,
      'family',
      lastTs.current
   );

   if(a.messages?.length){
      lastTs.current=
      a.messages[
       a.messages.length-1
      ].ts;

      // later connect expo-av playback here
   }
 }catch(e){}

},1500);

return()=>{
 clearInterval(videoPoll);
 clearInterval(audioPoll);
}

},[]);

const endCall=async()=>{
 await endHelpSession(
   session.sessionId
 );
 navigation.goBack();
}

return(
<SafeAreaView style={styles.safe}>

<Text style={styles.title}>
Live Assistance Session
</Text>

<View style={styles.streamBox}>
{
frame?
<Image
 style={styles.stream}
 source={{
uri:`data:image/jpeg;base64,${frame}`
 }}
/>
:
<Text style={styles.waiting}>
Waiting for Pi Camera...
</Text>
}
</View>

<View style={styles.controls}>

<TouchableOpacity style={styles.micBtn}>
<Text style={styles.btnText}>
🎙 Talk
</Text>
</TouchableOpacity>

<TouchableOpacity
style={styles.endBtn}
onPress={endCall}
>
<Text style={styles.btnText}>
End Session
</Text>
</TouchableOpacity>

</View>

<View style={styles.infoCard}>
<Text style={styles.label}>
Features
</Text>
<Text style={styles.item}>• Live camera stream</Text>
<Text style={styles.item}>• Two-way voice</Text>
<Text style={styles.item}>• Remote assistance</Text>
<Text style={styles.item}>• Emergency guidance</Text>
</View>

</SafeAreaView>
)
}

const styles=StyleSheet.create({
safe:{
flex:1,
backgroundColor:'#070B14',
padding:20
},

title:{
color:'white',
fontSize:28,
fontWeight:'800',
marginBottom:20
},

streamBox:{
height:280,
borderRadius:20,
overflow:'hidden',
backgroundColor:'#111827',
justifyContent:'center',
alignItems:'center'
},

stream:{
width:'100%',
height:'100%'
},

waiting:{
color:'#9CA3AF'
},

controls:{
flexDirection:'row',
marginTop:20,
gap:15
},

micBtn:{
flex:1,
padding:18,
backgroundColor:'#06B6D4',
borderRadius:18,
alignItems:'center'
},

endBtn:{
flex:1,
padding:18,
backgroundColor:'#EF4444',
borderRadius:18,
alignItems:'center'
},

btnText:{
color:'white',
fontWeight:'700'
},

infoCard:{
marginTop:25,
backgroundColor:'#111827',
padding:18,
borderRadius:18
},

label:{
color:'white',
fontSize:18,
fontWeight:'700',
marginBottom:12
},

item:{
color:'#D1D5DB',
marginTop:7
}
})